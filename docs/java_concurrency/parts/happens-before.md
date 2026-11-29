---
title: happens-before：如何判断程序有没有并发安全问题
---

上一节的 volatile 示例中，线程 A 先写入普通变量，再设置完成标记；线程 B 读到标记以后，就能使用此前准备好的数据。为什么一个普通变量的读取，也能得到 volatile 提供的保证？

判断这类代码，需要把“写入数据”和“读取数据”之间的联系找出来。**happens-before 就是 JMM 用来表达这种先后与可见性关系的规则。** 它既能解释锁和 volatile 的数据交接，也能说明线程启动、结束等待为什么可以传递结果。

### 为什么需要 happens-before

假设线程 A 写入 `x = 42`，线程 B 随后读取 `x`。这里的“随后”如果只是指 B 晚启动了一会儿，或者日志显示它的读取时间更晚，还不足以证明 B 能读到 42。

我们需要的是语言规范认可的关系。把 A、B 两个操作之间的这种关系写作 `A happens-before B`，表示 A 在内存模型中先于 B，相关写入对 B 具有可见性保证。

例如，如果对 `x` 的写入 happens-before 它的读取，并且没有其他写入干扰，那么读取就应得到这次写入的值。存在其他写入时，还必须结合那些写入之间的关系判断，不能只找到一条链，就断言一定读到自己关心的那个值。

happens-before 也不等于机器指令的实际执行时间表。编译器和处理器可以在不违反内存模型的前提下优化；规则约束的是程序可以观察到的行为，而不是要求底层逐条照着源码执行。

这与原文涉及的 `as-if-serial` 可以联系起来理解：前者用于分析线程间的关系，后者要求优化保持单线程语义。二者都给实现保留优化空间，但跨线程的可见性不能仅由单线程语义推出。

### 八条规则

沿用常见的八条规则分类，可以把分析中会用到的关系整理如下。这里的“后续”指规范确定的顺序，而不是单凭时钟比较谁早谁晚。

| # | 规则 | 内容 |
| --- | --- | --- |
| 1 | **程序顺序规则** | 同一线程中，按程序顺序，前面的操作 happens-before 后面的操作 |
| 2 | **锁定规则** | 对一把锁的释放 happens-before 随后对同一把锁的获取 |
| 3 | **volatile 变量规则** | 对一个 volatile 变量的写 happens-before 同步顺序中后续对同一变量的读 |
| 4 | **传递规则** | 如果 A happens-before B，且 B happens-before C，那么 A happens-before C |
| 5 | **线程启动规则** | 对某个线程的 `start()` 调用 happens-before 该线程中的操作 |
| 6 | **线程中断规则** | 对线程的中断操作 happens-before 另一个线程确定该中断已发生，例如检测到中断状态或收到相应的 `InterruptedException` |
| 7 | **线程终结规则** | 一个线程中的操作 happens-before 另一个线程检测到它已经终止；等待它结束的 `join()` 正常返回是常见方式 |
| 8 | **对象终结规则** | 一个对象构造函数的结束 happens-before 该对象的 `finalize()` 方法开始 |

这是一种便于学习的归纳，不是规范全部规则的穷举。例如，默认初始化也有相应保证。第 8 条属于终结机制的规则；`finalize()` 已被弃用并标记为待移除，不能据此设计新的资源管理或线程协作方案。

实际分析中，程序顺序、跨线程同步关系和传递性通常需要一起使用。接下来仍从普通变量与 volatile 标记的例子看起。

### 规则 1：程序顺序规则

假设对象在线程启动前创建好，两个线程使用同一个实例，只有一个线程调用一次 `writer()`，没有其他写入：

```java
class VolatileExample {
    int x = 0;
    volatile boolean v = false;

    public void writer() {
        x = 42;      // A：写普通变量
        v = true;    // B：写 volatile 标记
    }

    public void reader() {
        if (v) {                 // C：读 volatile 标记
            System.out.println(x); // D：读普通变量
        }
    }
}
```

在写线程内部，`x = 42` 先于 `v = true`，因此有 `A → B`。在读线程内部，如果进入了分支，读取 `v` 先于读取 `x`，因此有 `C → D`。这里的箭头都表示 happens-before 关系。

但这时我们只有两段各自位于一个线程内的关系，还没有把写线程和读线程连接起来。仅凭两边都按照源码顺序编写，不能证明 D 能看到 A 的写入。

### 规则 3：volatile 变量规则

如果 C 读到了 B 写入的 `true`，就可以通过同一个 volatile 变量 `v` 建立 `B → C`。

这条关系要求写入和读取对应同一个变量。一个线程写 volatile 字段 `v1`，另一个线程读无关的 volatile 字段 `v2`，不能据此建立两者之间的同步关系。

它也不是“禁用了缓存”的另一种说法。volatile 定义的是线程间读写的语义，JVM 可以结合编译器约束和具体硬件实现。分析这段代码时，需要用的是这条跨线程的关系，而不是猜测缓存是否被清空。

### 规则 4：传递性

现在把三段关系连起来：

```text
A：写 x = 42
    ↓ 程序顺序
B：写 volatile v = true
    ↓ volatile 写—读关系
C：读 v，得到 true
    ↓ 程序顺序
D：读 x
```

由传递性可得 `A → D`。在前面约定的单次写入场景中，D 必须读到 42。注意，链条必须一直连到真正读取普通数据的 D，不能只推导到“读到了标记”就结束。

下面保留原来的 `Transitivity` 示例，让两个线程直接并发运行：

```java
public class Transitivity {
    int x = 0;
    volatile boolean v = false;

    public static void main(String[] args) throws InterruptedException {
        Transitivity example = new Transitivity();
        Thread threadA = new Thread(example::writer);
        Thread threadB = new Thread(example::reader);

        threadA.start();
        threadB.start();
        threadA.join();
        threadB.join();
    }

    public void writer() {
        x = 42;
        v = true;
    }

    public void reader() {
        if (v) {
            System.out.println(x);
        }
    }
}
```

线程 B 可能先读到 `false`，于是没有输出；如果进入分支，则应输出 42。这里的两个 `join()` 只让主线程等待示例结束，没有先等待 A 结束再启动 B，因此 A 与 B 之间的数据交接仍由 volatile 保证。

如果把 `threadA.join()` 放在 `threadB.start()` 之前，那么 A 的操作还能通过“线程结束 → 主线程等待返回 → 启动 B”建立另一条链。那段程序可以正确运行，但不适合单独说明 volatile 的作用。

普通变量 `x` 能够被正确读取，是程序顺序、volatile 同步关系与传递性共同作用的结果。它们把一次标记交接扩展成了数据发布，而不是只保证 `v` 这个值本身。

### 规则 2：管程中锁的规则

换成前面使用过的 synchronized，跨线程的连接点就变成了同一把锁上的释放与获取。

假设 `x` 初始为 10，多个线程对同一个实例执行下面的代码，其他地方不再修改它：

```java
synchronized (this) {
    if (this.x < 12) {
        this.x = 12;
    }
}
```

线程 A 先取得锁，修改 `x` 并释放锁；线程 B 随后取得同一个 `this` 对应的锁，再检查 `x`。此时可以建立：

```text
A 写 x = 12 → A 释放锁 → B 取得同一把锁 → B 读 x
```

中间是锁定规则，两端是各自线程中的程序顺序，再由传递性得到写入与读取的关系。因此，在没有其他修改的前提下，B 会读到 12。

如果 A、B 操作的是不同实例，那么 `this` 对应的锁也不同，这条跨线程的连接就不存在。需要核对的是**锁对象是否相同**，不能只看两段代码里是否都出现了 synchronized。Lock 的成功获取与释放也提供相应的内存同步保证。

### 规则 5：线程 start() 规则

启动线程时，也可以把启动前准备好的数据交给新线程。

下面仍使用原来的“启动前把 `i` 从 0 改成 1”这个例子。把 `i` 放在共享对象中，局部引用 `state` 保持不变，lambda 才能合法地捕获它：

```java
public class StartHappenBefore {
    static class State {
        int i;
    }

    public static void main(String[] args) {
        State state = new State();
        Thread threadB = new Thread(() -> {
            System.out.println(state.i); // 输出 1
        });

        state.i = 1;
        threadB.start();
    }
}
```

主线程的赋值先于 `start()`，`start()` 又 happens-before 子线程中的操作，因此这次普通字段写入对 B 可见。没有其他写入时，B 输出 1。

这里依赖的是 `start()`，而不是 `new Thread(...)`。本例先创建线程对象、再赋值，仍然成立；如果把赋值移到 `start()` 后面，就不能再通过启动规则保证 B 的读取结果。

### 规则 7：线程 join() 规则

反过来，子线程完成工作以后，主线程可以通过等待它结束来取得结果：

```java
public class JoinHappenBefore {
    static class State {
        int i;
    }

    public static void main(String[] args) throws InterruptedException {
        State state = new State();
        Thread threadB = new Thread(() -> {
            state.i = 1;
        });

        threadB.start();
        threadB.join();
        System.out.println(state.i); // 输出 1
    }
}
```

线程 B 写入 `state.i`，随后结束。主线程通过 `join()` 等到 B 结束后，再读取这个字段，因此可以建立：

```text
B 写 i = 1 → B 结束 → 主线程 join() 正常返回 → 主线程读 i
```

这个场景不要求 `i` 是 volatile，因为已经有另一条可靠的同步路径。

使用时要区分“调用过 join”与“确认目标线程结束”。带超时的 `join` 可能因为超时而返回，此时线程仍在运行；等待也可能被中断。只有确认线程终止，才能使用对应的终结保证。[Thread API 文档](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Thread.html#join())对这些返回条件有具体说明。

### 怎么用它判断并发安全

回到 `x` 与 `v` 的例子，实际分析可以沿着同一条路径进行：

1. 找出要保证的结果：读到发布标记后，读取 `x` 应当得到 42。
2. 标出共享数据的相关写入与读取：A 写 `x`，D 读 `x`，并检查是否还有其他写入者。
3. 找到线程之间的连接：同一个 volatile 变量、同一把锁，或者启动与终结等同步关系。
4. 补上各线程内部的程序顺序，利用传递性，看关系能否一直连到目标读取。
5. 再检查业务操作的原子性，以及等待和唤醒能否使程序继续推进。

最后一步不能省略。即使每次读写都有适当的可见性和排序保证，两个线程对 volatile 计数器执行 `count++`，仍然可能读到同一个旧值后分别写回，导致丢失更新。happens-before 不会自动把多个动作合并为一个原子操作，也不能单独证明没有死锁或饥饿。

如果在两个冲突访问之间找不到 happens-before 关系，即它们访问同一个变量且至少一个是写，那么按照 JMM 的定义，这里存在数据竞争。它提示我们不能依赖未建立的同步保证，但不意味着每次运行都一定读到错误值。关于这一点，[语言规范](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4.5)区分了执行关系与具体观察结果。

因此，happens-before 应当用于证明具体的数据交接，而不是当成“看到某个关键字，整个程序就安全”的判据。先确认同步链是否成立，再检查它覆盖的是哪些访问、哪些业务要求，才能判断程序还有没有缺口。
