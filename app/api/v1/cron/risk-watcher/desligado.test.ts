import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * RISK_WATCHER_DESLIGADO=1 desliga o observador sem tirar a rota do crontab:
 * responde 200 `{ desligado: true }` e NÃO abre o cliente do banco.
 */
const criaCliente = vi.fn(() => {
  throw new Error("o banco não pode ser tocado com o interruptor ligado");
});

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: criaCliente }));
vi.mock("@/lib/auth/cron-auth", () => ({ autorizaCron: () => true }));

describe("risk-watcher — interruptor de instalação", () => {
  beforeEach(() => {
    criaCliente.mockClear();
  });
  afterEach(() => {
    delete process.env.RISK_WATCHER_DESLIGADO;
  });

  it("ligado: responde desligado e não toca no banco", async () => {
    process.env.RISK_WATCHER_DESLIGADO = "1";
    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://app/api/v1/cron/risk-watcher"));
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data?: { desligado?: boolean } };
    expect(corpo.data?.desligado).toBe(true);
    expect(criaCliente).not.toHaveBeenCalled();
  });

  it("controle negativo: sem o interruptor, a rota segue para o banco", async () => {
    const { GET } = await import("./route");
    await expect(GET(new NextRequest("http://app/api/v1/cron/risk-watcher"))).rejects.toThrow(
      /banco não pode ser tocado/,
    );
    expect(criaCliente).toHaveBeenCalled();
  });
});
