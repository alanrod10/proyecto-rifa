import { NextRequest, NextResponse } from 'next/server';
import { getDb, getSettings, logAudit, releaseExpiredReservations, invalidatePublicCache } from '@/lib/db';
import { getCurrentAdmin } from '@/lib/auth';
import { TOTAL_NUMBERS, SQL_IN_CHUNK_SIZE, DEFAULT_MAX_NUMBERS_PER_ORDER } from '@/lib/constants';
import { generateUniqueOrderCode, generatePrivateToken, cleanPhoneNumber, chunkArray, getClientIp } from '@/lib/utils';

export async function POST(request: NextRequest) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const body = await request.json();
    const { buyer_id, buyer_name, buyer_phone, payment_method, is_paid, numbers, notes } = body;

    const parsedBuyerId =
      buyer_id !== undefined && buyer_id !== null && String(buyer_id).trim() !== ''
        ? Number(buyer_id)
        : null;
    const hasExplicitBuyerId =
      parsedBuyerId !== null && Number.isInteger(parsedBuyerId) && parsedBuyerId > 0;

    if (!hasExplicitBuyerId && (!buyer_name || typeof buyer_name !== 'string' || buyer_name.trim().length < 2)) {
      return NextResponse.json({ error: 'Nombre de comprador requerido' }, { status: 400 });
    }

    const cleanPhone = cleanPhoneNumber(buyer_phone || '');
    if (!hasExplicitBuyerId && (!cleanPhone || cleanPhone.length < 6)) {
      return NextResponse.json({ error: 'Número de celular requerido' }, { status: 400 });
    }

    if (!Array.isArray(numbers) || numbers.length === 0) {
      return NextResponse.json({ error: 'Debes seleccionar al menos un número' }, { status: 400 });
    }

    const uniqueNumbers = Array.from(new Set(numbers.map(n => parseInt(String(n), 10))))
      .filter(n => !isNaN(n) && n >= 1 && n <= TOTAL_NUMBERS)
      .sort((a, b) => a - b);

    if (uniqueNumbers.length === 0) {
      return NextResponse.json({ error: 'Números inválidos' }, { status: 400 });
    }

    // Liberación reactiva sin throttle antes de venta directa
    await releaseExpiredReservations().catch(() => {});

    const settings = await getSettings();
    const maxNumbersPerOrder = Math.max(
      1,
      parseInt(settings.max_numbers_per_order || String(DEFAULT_MAX_NUMBERS_PER_ORDER), 10) || DEFAULT_MAX_NUMBERS_PER_ORDER
    );
    if (uniqueNumbers.length > maxNumbersPerOrder) {
      return NextResponse.json(
        { error: `No es posible asignar más de ${maxNumbersPerOrder} números en una única operación.` },
        { status: 400 }
      );
    }

    const unitPrice = Math.max(1, parseInt(settings.ticket_price || '100', 10));
    const totalAmount = uniqueNumbers.length * unitPrice;
    const reserveHours = Math.max(1, parseInt(settings.reserve_hours || '48', 10));

    const status = is_paid ? 'paid' : 'pending';
    const numberStatus = is_paid ? 'sold' : 'reserved';
    const expiresAt = new Date(Date.now() + reserveHours * 60 * 60 * 1000).toISOString();
    const privateToken = generatePrivateToken();

    const db = getDb();
    const tx = await db.transaction('write');

    try {
      const orderCode = await generateUniqueOrderCode(tx);

      // 1. Verificar disponibilidad de los números (en bloques de 500)
      const unavailable: number[] = [];
      const foundSet = new Set<number>();

      for (const chunk of chunkArray(uniqueNumbers, SQL_IN_CHUNK_SIZE)) {
        const placeholders = chunk.map(() => '?').join(',');
        const checkRes = await tx.execute({
          sql: `SELECT number, status FROM numbers WHERE number IN (${placeholders})`,
          args: chunk,
        });

        for (const row of checkRes.rows) {
          foundSet.add(Number(row.number));
          if (row.status !== 'available') {
            unavailable.push(Number(row.number));
          }
        }
      }

      for (const num of uniqueNumbers) {
        if (!foundSet.has(num)) unavailable.push(num);
      }

      if (unavailable.length > 0) {
        await tx.rollback();
        return NextResponse.json(
          {
            error: 'Algunos números ya no están disponibles',
            conflictNumbers: unavailable,
          },
          { status: 409 }
        );
      }

      // 2. Comprador (asociación exacta por buyer_id si se provee, o por teléfono normalizado)
      let buyerId: number;
      let resolvedBuyerName = typeof buyer_name === 'string' ? buyer_name.trim() : '';
      let resolvedBuyerPhone = cleanPhone;

      if (hasExplicitBuyerId) {
        const byIdRes = await tx.execute({
          sql: 'SELECT id, name, phone FROM buyers WHERE id = ? LIMIT 1',
          args: [parsedBuyerId],
        });

        if (byIdRes.rows.length === 0) {
          await tx.rollback();
          return NextResponse.json({ error: 'Comprador seleccionado no encontrado' }, { status: 404 });
        }

        buyerId = Number(byIdRes.rows[0].id);
        const currentName = String(byIdRes.rows[0].name || '').trim();
        const currentPhone = String(byIdRes.rows[0].phone ?? '').trim();

        if (!resolvedBuyerName || resolvedBuyerName.length < 2) {
          resolvedBuyerName = currentName;
        } else if (resolvedBuyerName.length > currentName.length) {
          await tx.execute({
            sql: 'UPDATE buyers SET name = ? WHERE id = ?',
            args: [resolvedBuyerName, buyerId],
          });
        }
        resolvedBuyerPhone = currentPhone || cleanPhone;
      } else {
        const existingBuyer = await tx.execute({
          sql: 'SELECT id, name FROM buyers WHERE phone = ? LIMIT 1',
          args: [cleanPhone],
        });

        if (existingBuyer.rows.length > 0) {
          buyerId = Number(existingBuyer.rows[0].id);
          const currentName = String(existingBuyer.rows[0].name || '').trim();
          // Conservar en el directorio principal el nombre más completo si el nuevo es más largo
          if (resolvedBuyerName.length > currentName.length) {
            await tx.execute({
              sql: 'UPDATE buyers SET name = ? WHERE id = ?',
              args: [resolvedBuyerName, buyerId],
            });
          }
        } else {
          const insertBuyer = await tx.execute({
            sql: 'INSERT INTO buyers (name, phone) VALUES (?, ?)',
            args: [resolvedBuyerName, cleanPhone],
          });
          buyerId = Number(insertBuyer.lastInsertRowid);
        }
      }

      // 3. Crear orden directa
      const insertOrder = await tx.execute({
        sql: `INSERT INTO orders (
          code, buyer_id, buyer_name, buyer_phone, payment_method, payment_status,
          unit_price, numbers_count, total_amount, numbers_list, private_token,
          expires_at, is_direct_sale, created_by_admin, paid_at, confirmed_by_admin, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        args: [
          orderCode,
          buyerId,
          resolvedBuyerName,
          resolvedBuyerPhone,
          payment_method || 'cash',
          status,
          unitPrice,
          uniqueNumbers.length,
          totalAmount,
          JSON.stringify(uniqueNumbers),
          privateToken,
          expiresAt,
          admin.username,
          is_paid ? new Date().toISOString() : null,
          is_paid ? admin.username : null,
          notes ? `Venta directa por ${admin.username}: ${notes}` : `Venta directa por ${admin.username}`,
        ],
      });

      const orderId = Number(insertOrder.lastInsertRowid);

      // 4. Asignar números exigiendo AND status = 'available' y rowsAffected === cantidad
      let updatedRowsCount = 0;
      for (const chunk of chunkArray(uniqueNumbers, SQL_IN_CHUNK_SIZE)) {
        const placeholders = chunk.map(() => '?').join(',');
        const updRes = await tx.execute({
          sql: `UPDATE numbers 
                SET status = ?, order_id = ?, updated_at = CURRENT_TIMESTAMP 
                WHERE number IN (${placeholders}) AND status = 'available'`,
          args: [numberStatus, orderId, ...chunk],
        });
        updatedRowsCount += Number(updRes.rowsAffected || 0);
      }

      if (updatedRowsCount !== uniqueNumbers.length) {
        await tx.rollback();
        return NextResponse.json(
          { error: 'Algunos números acaban de ser tomados por otra operación.' },
          { status: 409 }
        );
      }

      await tx.commit();
      invalidatePublicCache();

      await logAudit(
        admin.username,
        'DIRECT_SALE',
        {
          order_id: orderId,
          code: orderCode,
          buyer_id: buyerId,
          buyer_name: resolvedBuyerName,
          numbers_count: uniqueNumbers.length,
          is_paid,
          total_amount: totalAmount,
        },
        getClientIp(request.headers)
      );

      return NextResponse.json({
        success: true,
        order: {
          id: orderId,
          code: orderCode,
          private_token: privateToken,
          numbers: uniqueNumbers,
          total_amount: totalAmount,
          payment_status: status,
        },
      });
    } catch (txError) {
      await tx.rollback().catch(() => {});
      throw txError;
    }
  } catch (error) {
    console.error('Error al registrar venta directa:', error);
    return NextResponse.json({ error: 'Error al registrar venta directa' }, { status: 500 });
  }
}
