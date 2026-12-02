import { useAllEnvironmentShellsBootstrapped } from "~/state/entities";

/** Only while projects may still be on their way. With none at all, New thread opens the start page. */
export const usePeepsNewThreadDisabled = (projectCount: number): boolean =>
  !useAllEnvironmentShellsBootstrapped() && projectCount === 0;
