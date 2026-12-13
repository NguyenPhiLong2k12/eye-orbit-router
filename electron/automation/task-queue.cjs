class SerialTaskQueue {
  constructor() {
    this.tail = Promise.resolve();
    this.waiting = 0;
  }

  run(task) {
    if (typeof task !== 'function') throw new TypeError('A queued task must be a function.');
    this.waiting += 1;
    const result = this.tail.then(task, task);
    this.tail = result.catch(() => {}).finally(() => { this.waiting = Math.max(0, this.waiting - 1); });
    return result;
  }
}

module.exports = { SerialTaskQueue };
