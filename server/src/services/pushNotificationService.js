const { randomUUID, createHash } = require("crypto");
const PushSubscription = require("../models/PushSubscription");
const PushNotificationJob = require("../models/PushNotificationJob");
const RealtimeEvent = require("../models/RealtimeEvent");

const JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CLAIM_LEASE_MS = 60_000;
const RECIPIENT_BATCH_SIZE = 40;
const SEND_CONCURRENCY = 8;
const MAX_ATTEMPTS = 5;

class PushNotificationService {
  constructor({ env, provider = null, now = Date.now } = {}) {
    this.env = env || {};
    this.provider = provider || null;
    this.now = now;
    this.enabled = Boolean(this.env.VAPID_PUBLIC_KEY && this.env.VAPID_PRIVATE_KEY && this.env.VAPID_SUBJECT);
    this.running = false;
    this.timer = null;
  }

  async configureProvider() {
    if (!this.enabled) return;
    if (!this.provider) {
      const imported = await import("web-push");
      this.provider = imported.default || imported;
    }
    this.provider.setVapidDetails(
      this.env.VAPID_SUBJECT,
      this.env.VAPID_PUBLIC_KEY,
      this.env.VAPID_PRIVATE_KEY
    );
  }

  config() {
    return {
      enabled: this.enabled,
      publicKey: this.enabled ? this.env.VAPID_PUBLIC_KEY : null
    };
  }

  async subscribe({ userId, matchId, subscription }) {
    if (!this.enabled) {
      const error = new Error("Push notifications are not configured.");
      error.status = 503;
      throw error;
    }
    const endpointHash = createHash("sha256").update(subscription.endpoint).digest("hex");
    await PushSubscription.findOneAndUpdate(
      { userId, matchId, endpointHash },
      {
        $set: {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth }
        }
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    return { enabled: true };
  }

  async unsubscribe({ userId, matchId, endpoint }) {
    const endpointHash = createHash("sha256").update(endpoint).digest("hex");
    const result = await PushSubscription.deleteOne({ userId, matchId, endpointHash });
    return { removed: result.deletedCount > 0 };
  }

  async subscriptionStatus({ userId, matchId }) {
    const enabled = await PushSubscription.exists({ userId, matchId });
    return { enabled: Boolean(enabled) };
  }

  async enqueueWicket(event) {
    if (!this.enabled || event?.type !== "ball" || !event.wicket || !event.matchId ||
        !Number.isSafeInteger(event.matchCycle) || !Number.isSafeInteger(event.seq)) return false;
    const tag = `krikbuzz:${event.matchId}:${event.matchCycle}:${event.seq}`;
    try {
      await PushNotificationJob.create({
        matchId: event.matchId,
        matchCycle: event.matchCycle,
        seq: event.seq,
        title: "Wicket at Krikbuzz Live",
        body: "A wicket has fallen. Open the match centre for the score.",
        url: `/matches/${encodeURIComponent(event.matchId)}`,
        tag,
        expiresAt: new Date(this.now() + JOB_TTL_MS)
      });
      return true;
    } catch (error) {
      if (error.code === 11000) return false;
      throw error;
    }
  }

  async recoverRecentWickets() {
    if (!this.enabled) return 0;
    const events = await RealtimeEvent.find({
      type: "ball",
      createdAt: { $gte: new Date(this.now() - JOB_TTL_MS) },
      "payload.wicket": true
    }).select({ payload: 1 }).sort({ createdAt: -1 }).limit(1000).lean();
    let queued = 0;
    for (const entry of events) {
      if (await this.enqueueWicket(entry.payload)) queued += 1;
    }
    return queued;
  }

  async start() {
    if (!this.enabled || this.timer) return;
    await this.configureProvider();
    this.recoverRecentWickets().catch((error) => {
      console.error("Push job recovery failed:", error.code || error.name || "ERROR");
    });
    this.timer = setInterval(() => {
      this.drain().catch((error) => console.error("Push job processing failed:", error.code || error.name || "ERROR"));
    }, 1000);
    this.timer.unref?.();
  }

  async drain() {
    if (!this.enabled || this.running) return false;
    this.running = true;
    try {
      const now = new Date(this.now());
      const lockToken = randomUUID();
      const job = await PushNotificationJob.findOneAndUpdate({
        expiresAt: { $gt: now },
        $or: [
          { status: "pending", nextAttemptAt: { $lte: now } },
          { status: "sending", leaseUntil: { $lte: now } }
        ]
      }, {
        $set: { status: "sending", leaseToken: lockToken, leaseUntil: new Date(now.getTime() + CLAIM_LEASE_MS) }
      }, {
        new: true,
        sort: { nextAttemptAt: 1, createdAt: 1 }
      }).lean();
      if (!job) return false;

      const subscriptions = await PushSubscription.find({
        matchId: job.matchId,
        endpointHash: { $nin: job.sentEndpointHashes || [] }
      }).select("+endpoint +keys.p256dh +keys.auth").limit(RECIPIENT_BATCH_SIZE).lean();
      let failed = false;
      const payload = JSON.stringify({ title: job.title, body: job.body, url: job.url, tag: job.tag });
      for (let index = 0; index < subscriptions.length; index += SEND_CONCURRENCY) {
        const batch = subscriptions.slice(index, index + SEND_CONCURRENCY);
        await Promise.all(batch.map(async (subscription) => {
          try {
            await this.provider.sendNotification({
              endpoint: subscription.endpoint,
              keys: subscription.keys
            }, payload, { TTL: 3600, urgency: "high" });
          } catch (error) {
            const statusCode = Number(error.statusCode);
            if (statusCode === 404 || statusCode === 410) {
              await PushSubscription.deleteOne({ _id: subscription._id });
            } else {
              failed = true;
              return;
            }
          }
          await this.markRecipientSent(job._id, lockToken, subscription.endpointHash);
        }));
      }

      const sent = await PushNotificationJob.findById(job._id).select({ sentEndpointHashes: 1 }).lean();
      const remaining = await PushSubscription.exists({
        matchId: job.matchId,
        endpointHash: { $nin: sent?.sentEndpointHashes || [] }
      });
      if (!remaining) {
        await PushNotificationJob.updateOne(
          { _id: job._id, leaseToken: lockToken },
          { $set: { status: "sent", leaseToken: null, leaseUntil: null } }
        );
      } else {
        const attempts = failed ? job.attempts + 1 : job.attempts;
        const terminal = failed && attempts >= MAX_ATTEMPTS;
        const retryDelay = failed ? Math.min(60_000, 1000 * (2 ** attempts)) : 250;
        await PushNotificationJob.updateOne(
          { _id: job._id, leaseToken: lockToken },
          {
            $set: {
              status: terminal ? "failed" : "pending",
              attempts,
              nextAttemptAt: new Date(this.now() + retryDelay),
              leaseToken: null,
              leaseUntil: null
            }
          }
        );
      }
      return true;
    } finally {
      this.running = false;
    }
  }

  markRecipientSent(jobId, lockToken, endpointHash) {
    return PushNotificationJob.updateOne(
      { _id: jobId, leaseToken: lockToken },
      { $addToSet: { sentEndpointHashes: endpointHash } }
    );
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

function isAllowedPushEndpoint(value) {
  try {
    const endpoint = new URL(value);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || (endpoint.port && endpoint.port !== "443")) return false;
    const host = endpoint.hostname.toLowerCase();
    return host === "fcm.googleapis.com" ||
      host.endsWith(".fcm.googleapis.com") ||
      host === "updates.push.services.mozilla.com" ||
      host === "push.services.mozilla.com" ||
      host === "web.push.apple.com" ||
      // Microsoft Edge on Windows uses the Windows Push Notification Service.
      host.endsWith(".notify.windows.com");
  } catch {
    return false;
  }
}

module.exports = { PushNotificationService, isAllowedPushEndpoint };
