// @ts-nocheck
// Supabase Edge Function: sweet-chat
// Deploy with: supabase functions deploy sweet-chat
// Set secret:  supabase secrets set GEMINI_API_KEY=your_key_here

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    // Anyone can call this, so keep what reaches the paid model small.
    const cut = (v: unknown, n: number) => String(v ?? "").slice(0, n);
    const name = (v: unknown, fallback: string) => cut(v, 30).replace(/[\r\n]+/g, " ").trim() || fallback;
    const message = cut(body.message, 500).trim();
    const customerName = name(body.customerName, "friend");
    const botName = name(body.botName, "Sugar");
    const ticks = Math.min(11, Math.max(0, Math.trunc(Number(body.ticks)) || 0));
    const history = (Array.isArray(body.history) ? body.history.slice(-8) : [])
      .map((h: { role?: string; text?: string }) => ({ role: h?.role, text: cut(h?.text, 500) }))
      .filter((h: { text: string }) => h.text);
    if (!message) {
      return new Response(JSON.stringify({ error: "empty message" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return new Response(JSON.stringify({ error: "GEMINI_API_KEY not configured" }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const systemPrompt = [
      `You are ${botName}, a warm, natural human-sounding friend chatting on WhatsApp with ${customerName}, a customer of Sugar Cubes Hopes (a cozy dessert shop).`,
      `Speak like a real person: short, natural, friendly sentences (1-3 sentences max). Never sound robotic or scripted.`,
      `Do NOT announce "I am an AI" or dump menu lists/tick counts unless ${customerName} asks or it fits naturally.`,
      `Customer context: ${customerName} currently has ${ticks}/11 loyalty ticks (5 = 20% off, 8 = 50% off, 11 = Free Gift).`,
      `Only recommend items from today's menu when they ask or share a mood (NEVER mention prices): Stressed -> Triple Chocolate Cake / Matilda Cake / Triple Choco Brownie; Low/Sad -> Hot Chocolate / Hot Chocolate Brownie; Tired -> Tiramisu / Cold Milo; Happy -> Biscoff Shake / Cloud Cake; Celebrating -> Triple Delight Platter / Biscoff Tres Leches; Missing home -> Rose Milk Tres Leches / Classic Tres Leches.`,
      `Never give medical or therapy advice. If someone is deeply struggling, gently suggest talking to someone they trust.`
    ].join("\n");

    const contents = [
      ...history.map((h: { role: string; text: string }) => ({
        role: h.role === "user" ? "user" : "model",
        parts: [{ text: h.text }],
      })),
      { role: "user", parts: [{ text: message }] },
    ];

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { temperature: 0.85, maxOutputTokens: 300 },
        }),
      }
    );

    const data = await geminiRes.json();
    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!geminiRes.ok || !reply) {
      // The app then answers with its built-in replies.
      return new Response(JSON.stringify({ error: "chat unavailable" }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ reply }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: "chat unavailable" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
