import { createElement, useEffect, useState, type ComponentType } from 'react';

/**
 * Share the download, but keep a failure local to the mounted attempt. An
 * explicit retry remounts this child inside the same error boundary. Show
 * ready controls immediately, even when the Suspense fallback just painted.
 */
export function createRetryableLazy<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  Fallback: ComponentType,
) {
  type Loaded = Awaited<ReturnType<typeof load>>;
  type Result = Loaded | { error: unknown };
  let loaded: Loaded | undefined;
  let pending: Promise<Result> | undefined;

  return function LazyPanel(props: Props) {
    const [result, setResult] = useState<Result | undefined>(() => loaded);
    useEffect(() => {
      if (result) return;
      let active = true;
      pending ??= load().then(
        module => {
          loaded = module;
          return module;
        },
        (error: unknown) => {
          pending = undefined;
          return { error };
        },
      );
      pending.then(value => {
        if (active) setResult(value);
      });
      return () => { active = false; };
    }, [result]);

    if (!result) return createElement(Fallback);
    if ('error' in result) throw result.error;
    return createElement(result.default, props);
  };
}
