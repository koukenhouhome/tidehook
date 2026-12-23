import type { LocalRoundAction } from '@tidehook/core';

type Bindings = Readonly<Record<'left' | 'right', string>>;
type KeyPress = Pick<
  KeyboardEvent,
  | 'code'
  | 'repeat'
  | 'ctrlKey'
  | 'altKey'
  | 'metaKey'
  | 'shiftKey'
  | 'isComposing'
  | 'defaultPrevented'
>;
type Contact = Pick<
  PointerEvent,
  'pointerId' | 'clientX' | 'clientY' | 'button' | 'defaultPrevented'
>;
type Bounds = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;

/** One instance per local game. The host supplies validated, live key bindings. */
export function createLocalInput(getBindings: () => Bindings) {
  const blockers = new Set<'settings' | 'blur'>();
  const contacts = new Map<number, LocalRoundAction>();
  let pending: LocalRoundAction[] = [];

  return {
    setBlocked(reason: 'settings' | 'blur', blocked: boolean) {
      if (!blocked) {
        blockers.delete(reason);
        return;
      }
      blockers.add(reason);
      pending = [];
      contacts.clear();
    },

    /** Return true only when the host should suppress the browser default. */
    keyDown(event: KeyPress): boolean {
      if (
        blockers.size ||
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.shiftKey
      )
        return false;
      const { code } = event;
      const { left, right } = getBindings();
      if (code !== 'Enter' && code !== left && code !== right) return false;
      // Held controls still suppress browser scrolling without queuing more actions.
      if (event.repeat) return true;
      if (code === 'Enter') pending.push({ type: 'start' });
      else pending.push({ type: 'fire', player: code === left ? 0 : 1 });
      return true;
    },

    /** Both the pointer and the playable rectangle use viewport CSS pixels. */
    pointerDown(event: Contact, bounds: Bounds): boolean {
      if (
        blockers.size ||
        event.defaultPrevented ||
        event.button !== 0 ||
        contacts.has(event.pointerId)
      )
        return false;
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (!(x >= 0 && x < bounds.width && y >= 0 && y < bounds.height)) return false;
      const action: LocalRoundAction = { type: 'fire', player: x < bounds.width / 2 ? 0 : 1 };
      contacts.set(event.pointerId, action);
      pending.push(action);
      return true;
    },

    pointerUp(pointerId: number) {
      contacts.delete(pointerId);
    },

    /** Cancel only this contact's unconsumed shot. Completed taps stay queued. */
    pointerCancel(pointerId: number) {
      const shot = contacts.get(pointerId);
      if (!shot) return;
      contacts.delete(pointerId);
      pending = pending.filter((action) => action !== shot);
    },

    drain(): LocalRoundAction[] {
      const actions = pending;
      pending = [];
      return actions;
    },
  };
}
