// 按主题集中编排，每个主题内部从用法深入到原理和实现。
// 分篇文件用于维护，连续的主题分组直接显示在页面目录中。
export default {
  dir: 'parts',
  parts: [
    { title: '基础篇', articles: ['java-specifications', 'monitor', 'cas', 'cas-hardware'] },
    {
      title: '核心篇：并发与线程安全问题',
      articles: ['overview', 'thread-safe-question', 'thread-safe-answer'],
    },
    {
      title: '核心篇：synchronized 与等待通知',
      articles: ['synchronized', 'notify', 'mesa-synchronized'],
    },
    {
      title: '核心篇：Lock 与 AQS',
      articles: ['lock', 'aqs'],
    },
    {
      title: '核心篇：内存模型与内存屏障',
      articles: ['jmm', 'happens-before', 'jvm-memory-barriers', 'visibility-barriers', 'cpu-cache'],
    },
    { title: '核心篇：总结', articles: ['nature'] },
    { title: '实战篇', articles: ['juc', 'blocking-queue', 'thread-pool', 'distributed-lock'] },
    { title: '番外篇', articles: ['double-checked-locking', 'mysql-concurrency', 'redis-concurrency'] },
  ],
}
