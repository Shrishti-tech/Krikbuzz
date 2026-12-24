// Decides whether a failed session check means the stored token is invalid.
// Only an explicit rejection (401/403) ends the session: network errors, timeouts
// and server restarts keep the cached session so offline use and redeploys do not
// log fans out.
export function shouldEndSession(error) {
  const status = error?.response?.status;
  return status === 401 || status === 403;
}
