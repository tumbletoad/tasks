/** The project just made here, whose screen puts the focus on its name as it first shows it. */
let made: string | undefined;

export function madeNow(project: string): void {
  made = project;
}

/** Whether `project` is the one just made: true once. */
export function justMade(project: string): boolean {
  if (made !== project) return false;
  made = undefined;
  return true;
}
