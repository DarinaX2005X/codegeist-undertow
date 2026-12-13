// A screen's data: one call, its state, and a way to ask again. Answers of an older request never overwrite a newer one.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError, UiApiName, UiData, UiPayload } from '@contract';
import { api } from './client';

export type CallState<T> =
  | { status: 'loading'; data?: undefined; error?: undefined }
  | { status: 'ok'; data: T; error?: undefined }
  | { status: 'error'; data?: undefined; error: ApiError };

export function useCall<N extends UiApiName>(name: N, payload: UiPayload<N> | null, deps: readonly unknown[] = []) {
  const [state, setState] = useState<CallState<UiData<N>>>({ status: 'loading' });
  const seq = useRef(0);
  const key = JSON.stringify(payload);
  const run = useCallback(
    (quiet = false) => {
      if (payload === null) return;
      const n = ++seq.current;
      if (!quiet) setState({ status: 'loading' });
      const args = (payload === undefined ? [] : [payload]) as UiPayload<N> extends void ? [] : [UiPayload<N>];
      api(name, ...args).then((res) => {
        if (n !== seq.current) return;
        setState(res.ok ? { status: 'ok', data: res.data } : { status: 'error', error: res.error });
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name, key, ...deps],
  );
  useEffect(() => run(), [run]);
  return { ...state, reload: run } as CallState<UiData<N>> & { reload: (quiet?: boolean) => void };
}
