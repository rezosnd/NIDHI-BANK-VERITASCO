export async function staffApi(path, { method = 'GET', body, signal } = {}) {
  const headers = { Authorization: `Bearer ${localStorage.getItem('authToken') ?? ''}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const fallback = { 401: 'Please sign in again.', 403: 'You do not have access to this action.', 404: 'The record is no longer available.' };
    throw new Error(error?.error || error?.message || fallback[response.status] || 'The request failed. Please try again.');
  }
  return response.headers.get('content-type')?.includes('application/json') ? response.json() : undefined;
}
