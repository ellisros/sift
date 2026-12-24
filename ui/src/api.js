export class Cancelled extends Error {}

/** Ask the main process; rejects with a sentence that can be shown as is. */
export async function call(name, ...args) {
  const reply = await window.sift.call(name, ...args)
  if (reply.cancelled) throw new Cancelled()
  if (reply.error) throw new Error(reply.error)
  return reply.ok
}
export const { on, pathOf } = window.sift
