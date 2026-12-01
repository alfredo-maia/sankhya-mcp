import { Injectable, ServiceUnavailableException, BadGatewayException } from '@nestjs/common';

/**
 * Cliente da API interna do serviço `whatsapp` (rede do compose, sem porta publicada).
 * Só esse serviço fala com o Evolution; o portal pede o pareamento e a desvinculação.
 */
@Injectable()
export class WhatsappGatewayClient {
  private baseUrl(): string {
    return (process.env.WHATSAPP_SERVICE_URL || 'http://whatsapp:3500').replace(/\/$/, '');
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl()}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.PORTAL_INTERNAL_KEY ?? '' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Number(process.env.WHATSAPP_SERVICE_TIMEOUT_MS || 30000)),
      });
    } catch {
      throw new ServiceUnavailableException('O assistente no WhatsApp não está ativo neste servidor. Fale com o administrador.');
    }
    const text = await res.text();
    let data: unknown; try { data = JSON.parse(text); } catch { data = { message: text }; }
    if (!res.ok) {
      const msg = (data as { message?: string })?.message || `HTTP ${res.status}`;
      throw new BadGatewayException(`WhatsApp: ${msg}`);
    }
    return data as T;
  }

  /** Cria (se preciso) a instância e pede um código de pareamento para o número. */
  pair(instance: string, phone: string): Promise<{ pairingCode: string | null; qr: string | null }> {
    return this.call('/internal/pair', { instance, phone });
  }

  /** QR atual (renova sozinho), sem reiniciar a conexão. */
  qr(instance: string): Promise<{ qr: string | null; connected: boolean }> {
    return this.call('/internal/qr', { instance });
  }

  /** Desconecta e remove a instância (best-effort no serviço). */
  unpair(instance: string): Promise<{ ok: boolean }> {
    return this.call('/internal/unpair', { instance });
  }

  /** Pede ao serviço para recarregar os vínculos agora (sem esperar o ciclo). */
  reload(): Promise<{ ok: boolean }> {
    return this.call('/internal/reload', {});
  }
}
