// How a command says what went wrong. gene-review-portal and
// variant-review-portal carry the same copy of this file: change both.

// node's own words for a mistyped flag, a file that is not there or a tool that
// failed are the message. What is left is this program's fault, and its stack is
// what a bug report needs.
const isBug = error =>
  (error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof RangeError) &&
  !`${/** @type {any} */ (error).code}`.startsWith('ERR_PARSE_ARGS') &&
  error.cause === undefined

export function messageOf(error) {
  return error.code === 'ENOENT' && error.path
    ? `no such file: ${error.path}`
    : // fetch says only that it failed, and why is in its cause
      error.message === 'fetch failed' && error.cause
      ? `could not connect: ${error.cause.message}`
      : error.message
}

/** Print an error nothing caught as one line under the command's name. */
export function reportErrors(command) {
  process.on('uncaughtException', error => {
    console.error(isBug(error) ? error : `${command}: ${messageOf(error)}`)
    process.exit(1)
  })
}
