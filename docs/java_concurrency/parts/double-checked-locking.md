---
title: 双重检查锁：为什么加了锁还需要 volatile？
---

### 为什么创建过程加了锁，读取仍可能出错

前面讨论过双重检查单例。它希望只创建一个对象，并让每个调用者都拿到初始化完成的实例，但下面的引用发布缺少必要保证：

```java
public class Singleton {
    private static Singleton singleton;   // 少了 volatile
    private int value;

    private Singleton() {
        value = 42;
    }

    public int getValue() {
        return value;
    }

    public static Singleton getSingleton() {
        if (singleton == null) {
            synchronized (Singleton.class) {
                if (singleton == null) {
                    singleton = new Singleton();
                }
            }
        }
        return singleton;
    }
}
```

两次检查各有作用：外层检查让已经取得实例的调用者跳过加锁；内层检查则处理多个线程都在外层看到 `null` 的情况。它们依次取得锁后，需要再次确认实例是否已由前一个线程创建，避免重复创建。

但“只创建一次”和“读到完整的初始化结果”是两项要求。创建对象并赋值，可以概括为三个逻辑步骤：

```text
memory = allocate();   // 1. 分配对象存储空间
ctorInstance(memory);  // 2. 执行构造初始化
singleton = memory;    // 3. 发布对象引用
```

加锁保护了创建过程，但外层判断读取的是普通字段。一旦线程 B 读到非空引用，就会跳过同步块；它没有取得 A 使用的那把锁，也就不能依赖这次锁交接来保证构造写入的可见性。

缺少安全发布时，B 可能先观察到对象引用，却没有观察到构造函数对普通字段的写入，例如 `getValue()` 读到 0。常见的“第 2、3 步重排”图，就是在帮助描述这种观察效果，不代表任何 JVM 都会机械地交换构造函数调用和引用赋值。

### volatile 如何补上引用发布的保证

将引用声明改为：

```java
private static volatile Singleton singleton;
```

就能把这次发布关联起来：A 先完成对象初始化，再执行 volatile 引用写入；B 通过 volatile 读取取得该引用后，可以观察到发布前的构造结果。这个保证针对的是对象的初始发布，如果对象后续还会被修改，那些修改仍需另行组织同步。

用前面介绍的 happens-before 规则，可以把它写成：

```text
A 在构造函数中写 value = 42
    → A 写入 volatile singleton 引用
    → B 通过 volatile 读取取得这个引用
    → B 读取对象的 value，得到 42
```

锁保护了检查和创建的过程，volatile 则让跳过同步块的读取也能接收到初始化结果。两者共同满足了开头的要求：只创建一个实例，并让调用者取得初始化完成的对象。

