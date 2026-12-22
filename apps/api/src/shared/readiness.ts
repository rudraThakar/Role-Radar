export type ComponentReadiness = "reachable" | "unreachable" | "not_configured";

export interface ApplicationReadiness {
  ready: boolean;
  components: {
    database: ComponentReadiness;
    redis: ComponentReadiness;
  };
}

export async function checkApplicationReadiness(
  databaseCheck: () => Promise<void>,
  redisCheck?: () => Promise<void>
): Promise<ApplicationReadiness> {
  const [database, redis] = await Promise.all([
    checkComponent(databaseCheck),
    redisCheck === undefined ? Promise.resolve<ComponentReadiness>("not_configured") : checkComponent(redisCheck)
  ]);
  return {
    ready: database === "reachable" && redis !== "unreachable",
    components: { database, redis }
  };
}

async function checkComponent(check: () => Promise<void>): Promise<ComponentReadiness> {
  try {
    await check();
    return "reachable";
  } catch {
    return "unreachable";
  }
}
