import { Container, getContainer } from "@cloudflare/containers";

export class BasinRetention extends Container {
  defaultPort = 8080;
  sleepAfter = "2m";
  envVars = { ACCOUNT: this.env.ACCOUNT, CLEANUP_TOKEN: this.env.CLEANUP_TOKEN };
}

export default {
  async scheduled(_event, env) {
    const job = getContainer(env.RETENTION, "tpr");
    const response = await job.fetch("http://internal/expire", { method: "POST" });
    if (response.status !== 204) throw Error("Basin retention failed " + response.status);
  },
};
