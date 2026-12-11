export async function updateApp(): Promise<void> {
  const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined
  await registration?.update().catch(() => undefined)
  window.location.reload()
}
