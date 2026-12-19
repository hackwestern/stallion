/** Stands in for node:crypto. The demo has no sign-in, so nothing here protects anything. */
export const randomInt = (max) => Math.floor(Math.random() * max);
const noSignIn = () => {
  throw new Error("The demo has no sign-in.");
};
export const randomBytes = noSignIn;
export const createHash = noSignIn;
