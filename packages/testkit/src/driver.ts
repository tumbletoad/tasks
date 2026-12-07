import { CheckedDriver, DEFAULT_DRIVER, loadDriver } from "@ttasks/storage";

let checked: Promise<CheckedDriver> | undefined;

/** The default driver, through the start-up check, once per process. */
export const checkedDriver = (): Promise<CheckedDriver> =>
  (checked ??= loadDriver(DEFAULT_DRIVER).then((driver) => CheckedDriver.check(driver)));
