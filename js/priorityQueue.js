/*
 * priorityQueue.js
 * A binary heap based Priority Queue.
 *
 * The heap is stored in an array. For the node at index i:
 *   parent = floor((i - 1) / 2), left child = 2i + 1, right child = 2i + 2
 *
 * compare(a, b) must return a negative number when `a` should come out
 * of the queue BEFORE `b` (i.e. `a` has higher priority).
 *
 * Time complexity:
 *   push  -> O(log n)
 *   pop   -> O(log n)
 *   peek  -> O(1)
 */
class PriorityQueue {
  constructor(compare) {
    this.heap = [];
    this.compare = compare;
  }

  size() {
    return this.heap.length;
  }

  isEmpty() {
    return this.heap.length === 0;
  }

  peek() {
    return this.heap[0];
  }

  // Add an item at the end and move it up until the heap order is restored.
  push(item) {
    this.heap.push(item);
    this.siftUp(this.heap.length - 1);
  }

  // Remove the highest priority item (the root).
  // The last item is moved to the root and pushed down to its correct place.
  pop() {
    if (this.heap.length === 0) return undefined;
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  siftUp(index) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.compare(this.heap[index], this.heap[parent]) >= 0) break;
      this.swap(index, parent);
      index = parent;
    }
  }

  siftDown(index) {
    const n = this.heap.length;
    while (true) {
      const left = 2 * index + 1;
      const right = 2 * index + 2;
      let best = index;
      if (left < n && this.compare(this.heap[left], this.heap[best]) < 0) best = left;
      if (right < n && this.compare(this.heap[right], this.heap[best]) < 0) best = right;
      if (best === index) break;
      this.swap(index, best);
      index = best;
    }
  }

  swap(i, j) {
    [this.heap[i], this.heap[j]] = [this.heap[j], this.heap[i]];
  }
}

// Allow the same file to be used in the browser and in Node.js tests.
if (typeof module !== "undefined" && module.exports) {
  module.exports = { PriorityQueue };
}
