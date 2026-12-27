import type { Signal } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';

export { createReconciledStorage };

// For the `storage` option of createResource: refreshing a list only updates the rows that changed, instead of rebuilding all of them.
function createReconciledStorage({ key }: { key: string }) {
  return <T>(initialValue: T): Signal<T> => {
    const [store, setStore] = createStore<{ value: unknown }>({ value: initialValue });

    const setValue = (update: unknown) => {
      const value = typeof update === 'function' ? update(unwrap(store.value)) : update;
      setStore('value', reconcile(value, { key }));
      return store.value;
    };

    return [() => store.value, setValue] as unknown as Signal<T>;
  };
}
