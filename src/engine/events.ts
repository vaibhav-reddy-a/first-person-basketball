export type EventHandler<T> = (payload: T) => void;

export class EventBus<M extends Record<string, unknown>> {
  private readonly handlers = new Map<keyof M, Set<EventHandler<never>>>();

  on<K extends keyof M>(event: K, fn: EventHandler<M[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(fn as EventHandler<never>);
    return () => this.off(event, fn);
  }

  off<K extends keyof M>(event: K, fn: EventHandler<M[K]>): void {
    this.handlers.get(event)?.delete(fn as EventHandler<never>);
  }

  emit<K extends keyof M>(event: K, payload: M[K]): void {
    this.handlers.get(event)?.forEach((fn) => (fn as EventHandler<M[K]>)(payload));
  }
}
