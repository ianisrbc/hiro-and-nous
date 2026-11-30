export function instant(day: string, time: string) {
  const wall = Date.parse(day + "T" + time.slice(0, 5) + ":00Z");
  let guess = wall;
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  for (let i = 0; i < 3; i++) {
    const actual = Date.parse(
      fmt.format(new Date(guess)).replace(" ", "T") + ":00Z",
    );
    if (actual === wall) return guess;
    guess += wall - actual;
  }
  throw new Error("Heure locale inexistante");
}
export function syncFailure(code: number, attempts: number) {
  return {
    status:
      code === 412 || code === 409
        ? "conflit externe"
        : code === 401 || code === 403
          ? "reconnexion requise"
          : "échec temporaire",
    attempts: attempts + 1,
    next_at: new Date(
      Date.now() + Math.min(3600, 60 * 2 ** attempts) * 1000,
    ).toISOString(),
  };
}
