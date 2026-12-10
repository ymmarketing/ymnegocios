// Desativado: o check-in agora é feito pela área da equipe (função "equipe", com login por e-mail).
Deno.serve(() => new Response(JSON.stringify({ erro: "desativado: use /equipe.html" }), { status: 410, headers: { "Content-Type": "application/json" } }));
