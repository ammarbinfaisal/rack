export const clientComponent = Symbol.for('rack.client');

export type ClientReference = { file: string; name: string };

export function markClientComponent(component: unknown, reference: ClientReference) {
  if (typeof component === 'function' && !(clientComponent in component)) {
    Object.defineProperty(component, clientComponent, { value: reference });
  }
}
