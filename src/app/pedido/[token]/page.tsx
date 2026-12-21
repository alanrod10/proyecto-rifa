'use client';

import ThemeToggle from '@/components/ThemeToggle';
import OrderVoucherPaymentBox from '@/components/portal/OrderVoucherPaymentBox';
import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  Ticket, CheckCircle, Clock, AlertCircle, XCircle, Copy, Share2, RefreshCw, ArrowLeft, Printer
} from 'lucide-react';
import {
  DEFAULT_CONTACT_PHONE,
  DEFAULT_CONTACT_PHONE_SECONDARY,
  DEFAULT_DRAW_CONDITION_SHORT,
  DEFAULT_DRAW_CONDITION_FULL,
} from '@/lib/constants';
import {
  formatTicketNumber, formatCurrency, formatWhatsAppPhone, buildBuyerWhatsAppUrl
} from '@/lib/utils';
import { useCopyToClipboard } from '@/hooks/useCopy';

interface OrderData {
  code: string; buyer_name: string; buyer_phone: string;
  payment_method: 'transfer' | 'cash';
  payment_status: 'pending' | 'paid' | 'cancelled' | 'expired';
  unit_price: number; numbers_count: number; total_amount: number;
  numbers: number[]; expires_at: string; paid_at: string | null;
  created_at: string; private_token?: string;
}

interface RaffleData {
  name: string; description: string; prizes: string; draw_date: string;
  bank_alias: string; bank_cbu: string; bank_name: string; bank_holder: string;
  contact_phone: string; contact_phone_secondary: string; rules_terms: string;
}

export default function BuyerPrivateOrderPage() {
  const params = useParams();
  const token = params?.token as string;

  const [order, setOrder] = useState<OrderData | null>(null);
  const [raffle, setRaffle] = useState<RaffleData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const { copiedField, copyToClipboard } = useCopyToClipboard(3000);
  const copied = copiedField === 'voucher_url';

  const fetchOrderData = async (isManualRefresh = false) => {
    if (!token) return;
    try {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      const res = await fetch(`/api/orders/${token}`);
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'No se pudo cargar la información de la operación.');
        return;
      }

      setOrder(data.order);
      setRaffle(data.raffle);
    } catch (err) {
      console.error('Error al consultar pedido:', err);
      setError('Error de conexión al consultar el pedido.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchOrderData();
  }, [token]);

  const copyUrl = () => {
    if (typeof window === 'undefined') return;
    copyToClipboard(window.location.href, 'voucher_url');
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-page">
        <div className="text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-brand-link animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">Cargando comprobante digital...</p>
        </div>
      </div>
    );
  }

  if (error || !order || !raffle) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-page">
        <div className="bg-surface max-w-md w-full p-6 rounded-2xl border border-slate-200 shadow-xl text-center space-y-4">
          <div className="p-3 bg-red-100 text-red-600 dark:text-red-400 rounded-full w-12 h-12 mx-auto flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-slate-900">Enlace no encontrado</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            {error || 'No encontramos ninguna operación activa asociada a este enlace.'}
          </p>
          <div className="pt-2 flex flex-col gap-2">
            <Link
              href="/"
              className="w-full bg-brand-600 hover:bg-brand-700 text-white font-medium py-2.5 rounded-xl text-sm transition"
            >
              Ir al Portal Principal
            </Link>
            <Link href="/consultar" className="text-xs text-slate-500 hover:text-slate-800 py-1">
              Consultar por referencia
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const formattedNumbers = order.numbers.map(formatTicketNumber).join(', ');
  const whatsappMsg =
    order.payment_method === 'cash'
      ? `¡Hola! Soy *${order.buyer_name}*.\n\n` +
        `★ Tengo la reserva de la *${raffle.name || 'Gran Rifa Familiar'}*:\n` +
        `• *Código:* ${order.code}\n` +
        `• *Números (${order.numbers_count}):* ${formattedNumbers}\n` +
        `• *Total:* ${formatCurrency(order.total_amount)}\n` +
        `• *Método de pago:* En efectivo\n\n` +
        `► Me comunico para coordinar la entrega del dinero. ¡Muchas gracias!`
      : `¡Hola! Soy *${order.buyer_name}*.\n\n` +
        `★ Tengo la reserva de la *${raffle.name || 'Gran Rifa Familiar'}*:\n` +
        `• *Código:* ${order.code}\n` +
        `• *Números (${order.numbers_count}):* ${formattedNumbers}\n` +
        `• *Total:* ${formatCurrency(order.total_amount)}\n` +
        `• *Método de pago:* Transferencia bancaria\n\n` +
        `► Te adjunto aquí el comprobante de transferencia para validar mi pago. ¡Muchas gracias!`;

  const phoneAlan = raffle.contact_phone || DEFAULT_CONTACT_PHONE;
  const phoneYilda = raffle.contact_phone_secondary || DEFAULT_CONTACT_PHONE_SECONDARY;
  const whatsappUrlAlan = `https://wa.me/${formatWhatsAppPhone(phoneAlan)}?text=${encodeURIComponent(
    whatsappMsg
  )}`;
  const whatsappUrlYilda = `https://wa.me/${formatWhatsAppPhone(
    phoneYilda
  )}?text=${encodeURIComponent(whatsappMsg)}`;

  const hasPrivateToken = Boolean(order.private_token);

  const buyerWaVoucherUrl = hasPrivateToken
    ? buildBuyerWhatsAppUrl({
        buyerName: order.buyer_name,
        buyerPhone: order.buyer_phone,
        orderCode: order.code,
        numbers: order.numbers,
        totalAmount: order.total_amount,
        paymentStatus: order.payment_status,
        privateToken: order.private_token!,
      })
    : '';

  return (
    <div className="min-h-screen bg-page py-6 px-4 flex flex-col items-center">
      {/* Botón Volver */}
      <div className="max-w-xl w-full mb-4 flex items-center justify-between print:hidden">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-brand-link transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Volver a la portada
        </Link>
        <div className="flex items-center gap-2">
          <button
            onClick={() => fetchOrderData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-brand-link bg-surface border border-slate-300 px-2.5 py-1 rounded-lg transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Actualizar estado
          </button>
          <ThemeToggle />
        </div>
      </div>

      {/* Tarjeta Tipo Boleto / Comprobante */}
      <div className="animate-slide-up max-w-xl w-full bg-surface rounded-3xl shadow-xl border border-slate-200 overflow-hidden">
        <div className="theme-night bg-gradient-to-br from-night-900 to-night-950 text-white p-6 relative">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase font-bold tracking-wider text-slate-300">
              Comprobante de Reserva
            </span>
            <span className="font-mono font-bold text-sm bg-white/10 px-3 py-1 rounded-full border border-white/15">
              Ref: {order.code}
            </span>
          </div>
          <h2 className="text-2xl font-black mt-2">{raffle.name || 'Gran Rifa Familiar'}</h2>
          <p className="text-xs text-slate-300 mt-1">
            Titular: <strong className="text-white">{order.buyer_name}</strong> •{' '}
            {hasPrivateToken ? (
              <a
                href={buyerWaVoucherUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-white font-mono"
                title="Enviar este comprobante al WhatsApp del comprador"
              >
                {order.buyer_phone}
              </a>
            ) : (
              <span className="font-mono text-slate-200">{order.buyer_phone}</span>
            )}
          </p>

          <div className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-black shadow-sm">
            {order.payment_status === 'paid' && (
              <span className="bg-emerald-700 text-white flex items-center gap-1.5 px-3 py-1 rounded-full">
                <CheckCircle className="w-4 h-4" />
                PAGO CONFIRMADO — PARTICIPANDO
              </span>
            )}
            {order.payment_status === 'pending' && (
              <span className="bg-amber-400 text-amber-950 flex items-center gap-1.5 px-3 py-1 rounded-full">
                <Clock className="w-4 h-4" />
                RESERVA PENDIENTE DE PAGO
              </span>
            )}
            {order.payment_status === 'expired' && (
              <span className="bg-slate-400 text-slate-950 flex items-center gap-1.5 px-3 py-1 rounded-full">
                <Clock className="w-4 h-4" />
                RESERVA VENCIDA
              </span>
            )}
            {order.payment_status === 'cancelled' && (
              <span className="bg-red-600 text-white flex items-center gap-1.5 px-3 py-1 rounded-full">
                <XCircle className="w-4 h-4" />
                RESERVA CANCELADA
              </span>
            )}
          </div>
        </div>

        <div className="relative h-6 bg-slate-100 flex items-center justify-between px-2">
          <div className="w-5 h-5 rounded-full bg-slate-100 -ml-5 border-r border-slate-200" />
          <div className="flex-1 border-t-2 border-dashed border-slate-300 mx-2" />
          <div className="w-5 h-5 rounded-full bg-slate-100 -mr-5 border-l border-slate-200" />
        </div>

        <div className="p-6 space-y-6">
          <div>
            <span className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">
              Tus números asignados ({order.numbers_count}):
            </span>
            <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-3 bg-slate-50 rounded-2xl border border-slate-200">
              {order.numbers.map((num) => (
                <div
                  key={num}
                  className="bg-brand-600 text-white font-mono font-bold text-sm px-3 py-1.5 rounded-xl shadow-sm flex items-center gap-1"
                >
                  <Ticket className="w-3.5 h-3.5 text-brand-200" />
                  <span>{formatTicketNumber(num)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 space-y-2 text-xs">
            <div className="flex justify-between text-slate-600">
              <span>Cantidad de números:</span>
              <span className="font-semibold text-slate-800">{order.numbers_count}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Precio unitario:</span>
              <span className="font-semibold text-slate-800">
                {formatCurrency(order.unit_price)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Medio elegido:</span>
              <span className="font-semibold text-slate-800 capitalize">
                {order.payment_method === 'transfer' ? 'Transferencia Bancaria' : 'Efectivo'}
              </span>
            </div>
            <div className="border-t border-slate-200 pt-2 flex justify-between text-sm font-extrabold text-slate-900">
              <span>Total:</span>
              <span className="text-brand-link text-base">
                {formatCurrency(order.total_amount)}
              </span>
            </div>
          </div>

          {order.payment_status === 'pending' && (
            <OrderVoucherPaymentBox
              paymentMethod={order.payment_method}
              totalAmount={order.total_amount}
              expiresAt={order.expires_at}
              bankAlias={raffle.bank_alias}
              bankCbu={raffle.bank_cbu}
              bankName={raffle.bank_name}
              bankHolder={raffle.bank_holder}
              phoneAlan={phoneAlan}
              phoneYilda={phoneYilda}
              whatsappUrlAlan={whatsappUrlAlan}
              whatsappUrlYilda={whatsappUrlYilda}
            />
          )}

          <div className="border-t border-slate-100 pt-4 space-y-2.5 text-xs text-slate-600">
            <p><strong>Modalidad del sorteo:</strong> {raffle.draw_date || DEFAULT_DRAW_CONDITION_SHORT}</p>
            <p className="text-slate-500 leading-relaxed">{DEFAULT_DRAW_CONDITION_FULL}</p>
            <div>
              <strong>Premios en juego:</strong>
              <div className="mt-1 p-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-xs text-slate-700 whitespace-pre-line">
                {raffle.prizes}
              </div>
            </div>
            <p>
              <a
                href="/flyer-gran-rifa.png"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-brand-600 hover:text-brand-700 font-semibold"
              >
                <span>🖼️ Ver Flyer Oficial con fotos de los 20 premios</span>
              </a>
            </p>
            <p>
              <strong>Contacto Organización:</strong>{' '}
              <a
                href={`https://wa.me/${formatWhatsAppPhone(phoneAlan)}?text=${encodeURIComponent(`¡Hola Alan! Te escribo por mi reserva *${order.code}* de la Gran Rifa Familiar.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand-link font-semibold hover:underline"
              >
                Alan ({phoneAlan})
              </a>
              {' • '}
              <a
                href={`https://wa.me/${formatWhatsAppPhone(phoneYilda)}?text=${encodeURIComponent(`¡Hola Yilda! Te escribo por mi reserva *${order.code}* de la Gran Rifa Familiar.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand-link font-semibold hover:underline"
              >
                Yilda ({phoneYilda})
              </a>
            </p>
          </div>

          <div className="pt-2 border-t border-slate-100 flex flex-col gap-2 print:hidden">
            {hasPrivateToken && (
              <a
                href={buyerWaVoucherUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 bg-brand-600 hover:bg-brand-700 text-white font-bold py-2.5 rounded-xl text-xs transition shadow-sm"
              >
                <Share2 className="w-4 h-4" />
                Enviar comprobante al WhatsApp de {order.buyer_name}
              </a>
            )}

            <div className={`grid grid-cols-1 ${hasPrivateToken ? 'sm:grid-cols-2' : ''} gap-2`}>
              {hasPrivateToken && (
                <button
                  onClick={copyUrl}
                  className="w-full flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-2 rounded-xl text-xs transition"
                >
                  <Copy className="w-4 h-4" />
                  {copied ? '¡Enlace copiado!' : 'Copiar enlace privado'}
                </button>
              )}

              <button
                onClick={() => window.print()}
                className="w-full flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-2 rounded-xl text-xs transition"
              >
                <Printer className="w-4 h-4" />
                Imprimir / PDF
              </button>
            </div>
            {hasPrivateToken ? (
              <p className="text-xs text-slate-400 text-center">
                Guardá este enlace. Te permitirá volver a consultar esta constancia en cualquier
                momento.
              </p>
            ) : (
              <p className="text-xs text-slate-400 text-center">
                Estás viendo la consulta resumida por código de referencia ({order.code}) con
                teléfono protegido.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
