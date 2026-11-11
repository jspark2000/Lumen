export function createAnswerStream() {
  let text = "";
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => text,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set(next: string) {
      if (next === text) return;
      text = next;
      listeners.forEach(listener => listener());
    },
  };
}
export type AnswerStream = ReturnType<typeof createAnswerStream>;
