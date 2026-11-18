/** Test helper (#197): makes every `localStorage` access throw like a SecurityError. */
export function blockLocalStorage(): () => void {
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
  const blocked = (): never => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  };
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get: blocked,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: blocked,
  });
  return () => {
    if (original) Object.defineProperty(window, 'localStorage', original);
    else Reflect.deleteProperty(window, 'localStorage');
  };
}
