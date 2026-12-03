---
title: 从 volatile 到锁：内存屏障如何保证可见性
---

前面介绍了内存屏障的插入策略。现在沿用 `VisibilityTest` 中的停止标记：线程 A 循环读取 `flag`，线程 B 将它改为 `false`。要让 A 能够观察到这次修改，可以使用 volatile，也可以使用 synchronized 或 ReentrantLock。这些写法不同，JVM 怎样落实它们的可见性保证？

原例的核心操作可以简化为：

```text
读线程 A：                    写线程 B：
while (flag) {                flag = false
    count++
}
```

如果 `flag` 是普通字段，双方又没有同步，编译器就可能复用某次读取的结果。我们需要约束读写行为，让 B 的修改能够通过同步操作传递给 A。

下面先用三种同步方式完成这次交接，并向下追到屏障，再看显式调用 `storeFence()` 怎样进入屏障处理。源码以 **OpenJDK 8u402-b06 的 HotSpot C2** 为例；伪代码保留与可见性有关的路径，省略竞争、重入和异常处理。

### volatile 与内存屏障

最直接的方式，是将停止标记声明为 `volatile boolean flag = true`，其余读写逻辑保持不变。

在 C2 的 [parse3.cpp](https://github.com/openjdk/jdk8u/blob/jdk8u402-b06/hotspot/src/share/vm/opto/parse3.cpp) 中，volatile 字段访问会带上相应的内存语义，并插入屏障节点。屏障节点是编译器内部记录内存访问约束的表示，后续优化和代码生成需要遵守这些约束；它本身不是 CPU 指令。

源码中的屏障常使用 release（释放）和 acquire（获取）命名。它们可以与前文的四类屏障联系起来理解：

| 本节使用的名称              | 约束方向                               | 用前文的分类表达      |
| --------------------------- | -------------------------------------- | --------------------- |
| **释放屏障约束（release）** | 此前的读写不能越过发布操作，移到它之后 | LoadStore、StoreStore |
| **获取屏障约束（acquire）** | 后续的读写不能越过接收操作，移到它之前 | LoadLoad、LoadStore   |
| **StoreLoad 屏障约束**      | 保持此前写入与后续读取所需的顺序       | StoreLoad             |

这里表达的是需要保持的读写关系，不要求每一种关系都对应一条独立指令。以所选版本常见的 x86 路径为例，原来的读写可以展开如下，注释中的名称用于对应源码：

```text
写线程 B：
    释放屏障约束                  // HotSpot：MemBarRelease
    volatile 写 flag = false
    StoreLoad 屏障约束            // HotSpot：MemBarVolatile

读线程 A，每轮判断：
    value = volatile 读 flag
    获取屏障约束                  // HotSpot：MemBarAcquire
    如果 value 为 false，退出循环
    count++
```

写入前的释放屏障约束此前的访问，读取后的获取屏障约束后续的访问，写入后的 StoreLoad 屏障则补足相应的写—读排序要求。这样，发布与接收两端都有了明确的访问边界。

同时，volatile 读取本身也有编译约束，不能像普通字段那样被简单替换为循环外的一次读取。**volatile 的可见性由字段访问语义和这些屏障约束共同落实。** 它们既支持停止标记的交接，也能让写入标记之前准备的普通数据，对读到该标记后的操作可见。

### synchronized 与内存屏障

```text
写线程 B：
    synchronized (同一个 mutex) {
        flag = false
    }

读线程 A，每轮判断：
    synchronized (同一个 mutex) {
        value = flag
    }
    如果 value 为 false，退出循环
    count++
```

这里 `flag` 没有变成 volatile，可见性来自锁的交接。向下看 C2 的 [graphKit.cpp](https://github.com/openjdk/jdk8u/blob/jdk8u402-b06/hotspot/src/share/vm/opto/graphKit.cpp)，加锁后会插入获取屏障，解锁前会插入释放屏障。它们沿用前面的 acquire、release 约束方向；源码名称中的 `Lock` 表明这些节点用于锁操作的边界。上面的操作可以进一步展开为：

```text
写线程 B：
    取得 mutex
    获取屏障约束                  // HotSpot：MemBarAcquireLock
    flag = false
    释放屏障约束                  // HotSpot：MemBarReleaseLock
    释放 mutex

读线程 A：
    随后取得同一个 mutex
    获取屏障约束                  // HotSpot：MemBarAcquireLock
    value = flag
    释放屏障约束                  // HotSpot：MemBarReleaseLock
    释放 mutex
```

释放侧的屏障约束先前的写入，获取侧的屏障约束后续的读取；锁操作则在两个线程之间建立交接。于是，B 写入 `false` 并释放锁后，A 随后取得同一把锁，再读取 `flag`，就能看到这次修改。

**volatile 把屏障约束关联到字段访问，synchronized 把它们关联到锁的边界。** 后一种方式也能覆盖临界区中的普通字段，因此不需要再把 `flag` 声明为 volatile。

原例中的 `println` 也可以沿这条路径理解：所选版本的 [PrintStream.java](https://github.com/openjdk/jdk8u/blob/jdk8u402-b06/jdk/src/share/classes/java/io/PrintStream.java)在相应的 `println` 方法内部使用 `synchronized (this)`。写线程修改 `flag` 后打印，读线程在循环中向同一个 `System.out` 打印；如果读线程在写线程释放这把锁后再取得它，下一轮读取就受到这次锁交接的保证。这里最终起作用的仍是 synchronized 的锁操作与屏障约束。

### ReentrantLock 与内存屏障

```text
写线程 B：                         读线程 A，每轮判断：
    lock.lock()                       lock.lock()
    try {                             try {
        flag = false                      value = flag
    } finally {                       } finally {
        lock.unlock()                     lock.unlock()
    }                                 }
                                      如果 value 为 false，退出循环
                                      count++
```

ReentrantLock 没有通过 synchronized 保护这段代码，它的内存约束从哪里来？关键在于 **AQS 的 volatile 状态字段 `state`，以及获取锁时的 CAS 操作**。

根据 [ReentrantLock.java](https://github.com/openjdk/jdk8u/blob/jdk8u402-b06/jdk/src/share/classes/java/util/concurrent/locks/ReentrantLock.java) 和 [AbstractQueuedSynchronizer.java](https://github.com/openjdk/jdk8u/blob/jdk8u402-b06/jdk/src/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java)，非公平锁的无竞争、非重入路径可以简化为：

```text
AQS 内部：volatile int state = 0

lock()：
    CAS(state, 0, 1) 成功          // 原子更新，并具有相应的内存语义
    记录当前持锁线程

unlock()：
    清除持锁线程记录
    volatile 写 state = 0         // 发布锁已经释放
```

把临界区内的 `flag` 放回这条路径，就能看到与前两种方式相同的发布、接收结构：

```text
写线程 B：
    持锁写 flag = false
    释放屏障约束
    volatile 写 state = 0，释放锁
    StoreLoad 屏障约束

读线程 A：
    CAS 成功，将同一个 state 从 0 改为 1，取得锁
    获取屏障约束                  // 由成功的 CAS 操作提供相应效果
    读取 flag，得到 false
```

这段伪代码标注的是实现需要提供的内存效果，并不意味着 CAS 后一定单独生成一条获取屏障指令。CAS 的编译约束、原子指令自身的排序能力和必要的屏障共同完成获取操作；释放侧则沿着 volatile 写入路径落实相应约束。

因此，ReentrantLock 虽然在 Java 层通过 AQS 管理锁，最终仍要依靠这些底层内存约束，把释放前的普通写入传递给随后取得锁的线程。

### storeFence：显式调用内存屏障

前面介绍的 volatile 和锁，都由 JVM 添加所需的屏障。我们也可以在代码中直接调用屏障方法：

```java
UnsafeFactory.getUnsafe().storeFence();
```

`UnsafeFactory` 用来获取 `Unsafe` 对象，真正调用屏障的是 `storeFence()`。它要求：调用前的读写，不能被移到调用后的写入之后。这对应前面介绍的 LoadStore、StoreStore。例如：

```text
准备数据：a = 1
──────── 内存屏障 ────────       // Unsafe.storeFence()
后续写入操作

需要保持的顺序：准备数据 → 后续写入
不能把准备数据推迟到后续写入之后
```

它与 volatile 写入前、解锁前的释放屏障有相同的作用：**先准备数据，再发布数据，不能把这个顺序弄反。**

JVM 编译到 `storeFence()` 时，会添加相应的屏障。HotSpot 的 C2 编译器在 [library_call.cpp](https://github.com/openjdk/jdk8u/blob/jdk8u402-b06/hotspot/src/share/vm/opto/library_call.cpp) 中完成这项处理，主要步骤如下：

```text
编译 Unsafe.storeFence()：
    限制编译器移动前面的读写     // HotSpot：MemBarCPUOrder
    添加释放屏障                 // HotSpot：StoreFence
    根据处理器类型生成机器代码
```

注释中的名称是编译器内部使用的名称，作用仍然是保持前面说明的读写顺序。JVM 还提供了一个用 C++ 编写的实现，位于 [unsafe.cpp](https://github.com/openjdk/jdk8u/blob/jdk8u402-b06/hotspot/src/share/vm/prims/unsafe.cpp)。通过这个实现执行时，会调用释放屏障方法：

```text
Unsafe.storeFence()
    → JVM 中的 C++ 方法
    → 调用释放屏障方法           // HotSpot：OrderAccess::release()
```

可以看到，直接调用 `storeFence()`，最终也会使用 JVM 的内存屏障。**无论是 volatile、锁，还是显式调用屏障，都需要限制相关读写的顺序，才能让数据按要求交给另一个线程。** 其中，`storeFence()` 负责写入一侧的顺序，读取一侧仍需配合；只在普通字段的读循环里加这一句，并不能保证读到新值。

### 不同入口，相同的内存访问约束

把这些路径放在一起，可以看到不同写法最终怎样进入内存屏障处理：

| Java 层的写法         | 实现入口                     | 屏障约束作用在哪里                                               |
| --------------------- | ---------------------------- | ---------------------------------------------------------------- |
| volatile              | 对同一个 volatile 字段的读写 | 字段写入的发布边界、字段读取的接收边界，以及 volatile 访问的排序 |
| synchronized          | 同一监视器的释放与获取       | 解锁前的释放屏障约束、加锁后的获取屏障约束                       |
| ReentrantLock         | AQS 的 volatile 状态与 CAS   | 状态写入的释放与 StoreLoad 约束、成功获取时的获取屏障约束        |
| `Unsafe.storeFence()` | 显式屏障调用                 | 调用前的读写与后续写入之间，直接设置释放屏障约束                 |

**这些路径都使用内存屏障约束相关读写，为线程间的可见性提供底层支撑。** volatile、锁操作和显式调用把要求传递给 JVM，屏障再限制编译器和处理器怎样调整访问，维护“先准备并发布，再接收并使用”的关系。

这些屏障最终怎样执行，还要看目标处理器。例如，这个版本的 [x86-64 代码生成规则](https://github.com/openjdk/jdk8u/blob/jdk8u402-b06/hotspot/src/cpu/x86/vm/x86_64.ad)中，部分获取、释放屏障不生成额外的机器指令：编译器仍遵守约束，硬件已有的访问顺序或锁指令则提供所需的底层支撑。StoreLoad 同样是排序要求的名称，x86 并没有一条叫作 StoreLoad 的指令，具体使用哪些指令会在下一节展开。

下一节继续进入 CPU 层，解释缓存一致性、原子指令和内存排序如何支撑这些屏障约束。
