import { NextResponse } from 'next/server';
import db from '@/lib/db';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let body: { amount?: unknown; source?: unknown; pin?: unknown; description?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Indica una cantidad válida.' }, { status: 400 });
  }

  const cents = Math.round(Number(body.amount) * 100);
  if (!Number.isSafeInteger(cents) || cents < 1)
    return NextResponse.json({ error: 'Indica una cantidad válida.' }, { status: 400 });
  if (body.source !== 'cash' && body.source !== 'investment')
    return NextResponse.json({ error: 'Elige efectivo o invertido.' }, { status: 400 });
  if (
    body.description !== undefined &&
    (typeof body.description !== 'string' || body.description.trim().length > 200)
  )
    return NextResponse.json({ error: 'La descripción no puede superar 200 caracteres.' }, { status: 400 });

  const setting = db.prepare("SELECT value FROM app_settings WHERE key='secret_pin'").get() as
    | { value: string }
    | undefined;
  if (!setting || String(body.pin ?? '') !== setting.value)
    return NextResponse.json({ error: 'El PIN del adulto no es correcto.' }, { status: 401 });

  const { id } = await params;
  const result = db.transaction(() => {
    const member = db
      .prepare('SELECT cash_cents AS cash, investment_cents AS investment FROM members WHERE id=?')
      .get(id) as { cash: number; investment: number } | undefined;
    if (!member) return { error: 'No se encontró el miembro.', status: 404 };

    const balance = body.source === 'cash' ? member.cash : member.investment;
    if (balance < cents)
      return {
        error: body.source === 'cash' ? 'No hay suficiente efectivo.' : 'No hay suficiente dinero invertido.',
        status: 400,
      };

    if (body.source === 'cash') {
      db.prepare('UPDATE members SET cash_cents=cash_cents-? WHERE id=?').run(cents, id);
    } else {
      db.prepare('UPDATE members SET investment_cents=investment_cents-? WHERE id=?').run(cents, id);
      let remaining = cents;
      const goals = db
        .prepare('SELECT id,balance_cents AS balance FROM investments WHERE member_id=? ORDER BY id DESC')
        .all(id) as { id: number; balance: number }[];
      for (const goal of goals) {
        if (remaining === 0) break;
        const deduction = Math.min(goal.balance, remaining);
        if (deduction > 0) {
          db.prepare('UPDATE investments SET balance_cents=balance_cents-? WHERE id=?').run(
            deduction,
            goal.id,
          );
          remaining -= deduction;
        }
      }
    }
    const label = body.source === 'cash' ? 'efectivo' : 'invertido';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const note = description ? `Retirada de ${label}: ${description}` : `Retirada de ${label}`;
    db.prepare(
      "INSERT INTO transactions (member_id,kind,amount_cents,note) VALUES (?,'cash_out',?,?)",
    ).run(id, -cents, note);
    return { ok: true };
  })();

  if ('error' in result)
    return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
