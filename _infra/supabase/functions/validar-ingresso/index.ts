// Check-in na entrada: valida o código do QR e marca como usado. Protegido por um PIN da equipe.
import { cors, db, json } from "../_shared/comum.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.headers.get("x-checkin-pin") !== Deno.env.get("CHECKIN_PIN")) return json({ resultado: "pin", msg: "PIN da equipe incorreto" }, 401);

  const { codigo } = await req.json().catch(() => ({}));
  const cod = String(codigo ?? "").trim().toUpperCase();
  if (!/^AP-[A-Z0-9]{6}$/.test(cod)) return json({ resultado: "invalido", msg: "Código inválido" });

  const sb = db();
  const { data: ing } = await sb.from("ingressos").select("id,codigo,tipo,titular,usado_em").eq("codigo", cod).maybeSingle();
  if (!ing) return json({ resultado: "invalido", msg: "Ingresso não encontrado" });
  if (ing.usado_em) return json({ resultado: "usado", msg: `Já usado às ${new Date(ing.usado_em).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}`, titular: ing.titular, tipo: ing.tipo });

  // Marca como usado só se ainda não foi (evita duas leituras ao mesmo tempo)
  const { data: ok } = await sb.from("ingressos").update({ usado_em: new Date().toISOString() }).eq("id", ing.id).is("usado_em", null).select("id");
  if (!ok?.length) return json({ resultado: "usado", msg: "Já usado agora há pouco", titular: ing.titular, tipo: ing.tipo });
  return json({ resultado: "ok", msg: "Entrada liberada", titular: ing.titular, tipo: ing.tipo });
});
