const { PushNotificationService, isAllowedPushEndpoint } = require("../src/services/pushNotificationService");
const PushNotificationJob = require("../src/models/PushNotificationJob");

describe("push notification controls", () => {
  test("accepts only HTTPS endpoints hosted by supported push providers", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/opaque")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/opaque")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/opaque")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-pn1p.notify.windows.com/w/?token=opaque")).toBe(true);
    expect(isAllowedPushEndpoint("https://notify.windows.com.attacker.example/opaque")).toBe(false);
    expect(isAllowedPushEndpoint("https://evilnotify.windows.com.example/opaque")).toBe(false);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/opaque")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.attacker.example/opaque")).toBe(false);
    expect(isAllowedPushEndpoint("https://user@fcm.googleapis.com/opaque")).toBe(false);
    expect(isAllowedPushEndpoint("https://127.0.0.1/opaque")).toBe(false);
  });

  test("does not enqueue notifications when push is not configured", async () => {
    const service = new PushNotificationService({ env: {}, provider: { setVapidDetails: jest.fn() } });
    expect(service.config()).toEqual({ enabled: false, publicKey: null });
    await expect(service.enqueueWicket({
      type: "ball", wicket: true, matchId: "demo", matchCycle: 1, seq: 1
    })).resolves.toBe(false);
  });

  test("deduplicates durable jobs using match, cycle and ball sequence", async () => {
    const provider = { setVapidDetails: jest.fn() };
    const service = new PushNotificationService({
      env: { VAPID_PUBLIC_KEY: "public", VAPID_PRIVATE_KEY: "private", VAPID_SUBJECT: "mailto:test@example.com" },
      provider
    });
    const create = jest.spyOn(PushNotificationJob, "create").mockRejectedValue({ code: 11000 });
    const duplicate = await service.enqueueWicket({
      type: "ball", wicket: true, matchId: "demo", matchCycle: 2, seq: 7
    });
    expect(duplicate).toBe(false);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      matchId: "demo", matchCycle: 2, seq: 7,
      tag: "krikbuzz:demo:2:7",
      url: "/matches/demo"
    }));
    expect(JSON.stringify(service.config())).not.toContain("private");
    create.mockRestore();
  });
});
