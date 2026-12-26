// Sends the "new order" notification to the shop phone. The database calls it with an order id.
// It needs no caller login: it only ever notifies about a real order, once, shortly after it
// was placed, and returns nothing about the order.
// Secret needed: FIREBASE_SERVICE_ACCOUNT (the JSON key file of the Firebase project).
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const b64url = (data: Uint8Array | string) =>
  btoa(typeof data === "string" ? data : String.fromCharCode(...data))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function accessToken(account: { client_email: string; private_key: string }) {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const pem = account.private_key.replace(/-----[^-]+-----|\s/g, "");
  const key = await crypto.subtle.importKey(
    "pkcs8", Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: unsigned + "." + b64url(new Uint8Array(signature)),
    }),
  });
  if (!response.ok) throw new Error("Google refused the service account: " + response.status);
  return (await response.json()).access_token as string;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  try {
    const { order_id } = await req.json();
    const secret = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
    if (!secret || typeof order_id !== "string") return new Response("ok");

    // Claim the order first, so a repeated call cannot notify twice.
    const { data: order } = await db.from("orders")
      .update({ notified_at: new Date().toISOString() })
      .eq("id", order_id).is("notified_at", null)
      .gt("created_at", new Date(Date.now() - 10 * 60000).toISOString())
      .select("items, total, fulfillment").maybeSingle();
    if (!order) return new Response("ok");

    const { data: devices } = await db.from("push_devices").select("token");
    if (!devices?.length) return new Response("ok");

    const account = JSON.parse(secret);
    const bearer = await accessToken(account);
    const count = Array.isArray(order.items) ? order.items.length : 0;
    // No customer name or phone: the text passes through Google and shows on the lock screen.
    const body = `${count} item${count === 1 ? "" : "s"}, ₹${order.total}, ${order.fulfillment}. Open the app to see it.`;

    await Promise.all(devices.map(async ({ token }) => {
      const sent = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: "New order", body },
            // "screen" makes a tap open the orders list.
            data: { screen: "orders" },
            android: { priority: "HIGH", notification: { channel_id: "new_orders" } },
          },
        }),
      });
      // The app was removed from that phone.
      if (sent.status === 404) await db.from("push_devices").delete().eq("token", token);
      else if (!sent.ok) console.error("FCM send failed", sent.status);
    }));
    return new Response("ok");
  } catch (error) {
    console.error(error);
    return new Response("error", { status: 500 });
  }
});
