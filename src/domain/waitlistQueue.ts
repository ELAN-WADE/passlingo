interface QueueNode<T> {
  value: T;
  next: QueueNode<T> | null;
}

export class WaitlistQueue<T> {
  private head: QueueNode<T> | null = null;
  private tail: QueueNode<T> | null = null;
  private count = 0;

  get size(): number {
    return this.count;
  }

  isEmpty(): boolean {
    return this.count === 0;
  }

  enqueue(value: T): void {
    const node: QueueNode<T> = { value, next: null };
    if (this.tail === null) {
      this.head = node;
      this.tail = node;
    } else {
      this.tail.next = node;
      this.tail = node;
    }
    this.count += 1;
  }

  dequeue(): T | undefined {
    if (this.head === null) return undefined;
    const value = this.head.value;
    this.head = this.head.next;
    if (this.head === null) {
      this.tail = null;
    }
    this.count -= 1;
    return value;
  }

  peek(): T | undefined {
    return this.head?.value;
  }

  toArray(): T[] {
    const items: T[] = [];
    let current = this.head;
    while (current !== null) {
      items.push(current.value);
      current = current.next;
    }
    return items;
  }
}
