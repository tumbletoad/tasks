// What the service tells Settings > About about TTasks on this computer: the build it runs, the
// Agent Monitor's, the platform, and where the program, the data and the backups are. A path
// starts with `~` where it is under the person's home folder. Nothing here names a space, a
// project or a task.
import type { MonitorBuild, MonitorProblem } from "./monitor.ts";

/** A build of TTasks: its version and its build label, as `ttasks version` prints them. */
export interface AboutBuild {
  readonly version: string;
  readonly build: string;
}

export interface AboutView {
  /** The service, which is the program installed on this computer as it runs now. */
  readonly service: AboutBuild;
  /** The operating system, its release and the processor, such as "Windows 10.0.26300 x64". */
  readonly platform: string;
  /** The Agent Monitor (TTAM): its build when found and fitting, or why not. */
  readonly monitor:
    | { readonly fits: true; readonly build: MonitorBuild }
    | { readonly fits: false; readonly problem: MonitorProblem };
  readonly places: {
    readonly program: string;
    readonly data: string;
    readonly backups: string;
  };
}
