'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Banknote, Landmark, Phone, Plus, ShoppingCart, Shuffle, Ticket, Users, X,
} from 'lucide-react';
import { BuyerItem, NumberItem } from '@/lib/types';
import { TOTAL_NUMBERS } from '@/lib/constants';
import { formatCurrency, formatTicketNumber } from '@/lib/utils';

interface QuickAddNumbersModalProps {
  buyer: BuyerItem | null;
  unitPrice: number;
  maxNumbersPerOrder: number;
  onClose: () => void;
  onSuccess: (summaryMessage: string) => void;
}

export default function QuickAddNumbersModal({
  buyer,
  unitPrice,
  maxNumbersPerOrder,
  onClose,
  onSuccess,
}: QuickAddNumbersModalProps) {
  const [numbersInput, setNumbersInput] = useState('');
  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'transfer'>('cash');
  const [isPaid, setIsPaid] = useState(true);
  const [notes, setNotes] = useState('');
  const [randomLoading, setRandomLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictNumbers, setConflictNumbers] = useState<number[]>([]);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!buyer) return;
    setNumbersInput('');
    setSelectedNumbers([]);
    setPaymentMethod('cash');
    setIsPaid(true);
    setNotes('');
    setError(null);
    setConflictNumbers([]);
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(focusTimer);
  }, [buyer]);

  useEffect(() => {
    if (!buyer) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [buyer, onClose, submitting]);

  if (!buyer) return null;

  const handleAddManualNumbers = () => {
    if (!numbersInput.trim()) return;
    const valid = numbersInput
      .split(/[\s,;]+/)
      .map((t) => t.trim())
      .filter((t) => /^\d+$/.test(t))
      .map((t) => parseInt(t, 10))
      .filter((n) => n >= 1 && n <= TOTAL_NUMBERS);

    if (valid.length === 0) {
      setError('No se detectaron números válidos entre 1 y 100.000.');
      return;
    }

    const combined = Array.from(new Set([...selectedNumbers, ...valid])).sort((a, b) => a - b);
    if (combined.length > maxNumbersPerOrder) {
      setError(`No es posible asignar más de ${maxNumbersPerOrder} números en una sola operación.`);
      setSelectedNumbers(combined.slice(0, maxNumbersPerOrder));
      return;
    }

    setSelectedNumbers(combined);
    setNumbersInput('');
    setError(null);
    setConflictNumbers([]);
    inputRef.current?.focus();
  };

  const handleRandomSelect = async (count: number) => {
    if (randomLoading || submitting) return;
    const remainingCapacity = maxNumbersPerOrder - selectedNumbers.length;
    if (remainingCapacity <= 0) {
      setError(`Ya alcanzaste el tope de ${maxNumbersPerOrder} números por operación.`);
      return;
    }

    const targetCount = Math.min(count, remainingCapacity);
    const requestCount = Math.min(maxNumbersPerOrder, targetCount + Math.min(selectedNumbers.length, 30));

    try {
      setRandomLoading(true);
      setError(null);
      const res = await fetch(`/api/numbers?random=${requestCount}`);
      if (!res.ok) {
        setError('No se pudieron obtener números al azar en este momento.');
        return;
      }
      const data = await res.json();
      const existingSet = new Set(selectedNumbers);
      const candidates = ((data.numbers || []) as NumberItem[])
        .map((n) => Number(n.number))
        .filter((n) => !existingSet.has(n))
        .slice(0, targetCount);

      if (candidates.length === 0) {
        setError('No se encontraron más números libres disponibles para agregar.');
        return;
      }

      setSelectedNumbers((prev) => Array.from(new Set([...prev, ...candidates])).sort((a, b) => a - b));
      setConflictNumbers([]);
    } catch {
      setError('Error de red al obtener números al azar.');
    } finally {
      setRandomLoading(false);
    }
  };

  const removeNumber = (num: number) => {
    setSelectedNumbers((prev) => prev.filter((n) => n !== num));
    setConflictNumbers((prev) => prev.filter((n) => n !== num));
  };

  const removeConflictNumbers = () => {
    const conflictSet = new Set(conflictNumbers);
    setSelectedNumbers((prev) => prev.filter((n) => !conflictSet.has(n)));
    setConflictNumbers([]);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setConflictNumbers([]);

    if (selectedNumbers.length === 0) {
      setError('Debés añadir al menos un número a la venta.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/admin/direct-sale', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyer_id: buyer.id,
          buyer_name: buyer.name,
          buyer_phone: buyer.phone,
          payment_method: paymentMethod,
          is_paid: isPaid,
          numbers: selectedNumbers,
          notes: notes.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && Array.isArray(data.conflictNumbers) && data.conflictNumbers.length > 0) {
          setConflictNumbers(data.conflictNumbers);
          setError(`Los números [${data.conflictNumbers.map(formatTicketNumber).join(', ')}] ya no están disponibles.`);
        } else {
          setError(data.error || 'Error al registrar los nuevos números.');
        }
        return;
      }

      const assigned: number[] = data.order?.numbers || selectedNumbers;
      const preview = assigned.slice(0, 12).map(formatTicketNumber).join(', ');
      const extra = assigned.length > 12 ? ` (+${assigned.length - 12} más)` : '';
      const statusLabel = data.order?.payment_status === 'paid' ? 'PAGADO' : 'PENDIENTE';
      const totalPaid = data.order?.total_amount ?? assigned.length * unitPrice;

      onSuccess(
        `✓ Orden ${data.order?.code} asignada a ${buyer.name}: ${assigned.length} número(s) [${preview}${extra}] por ${formatCurrency(totalPaid)} (${statusLabel}).`
      );
    } catch {
      setError('Error de red al intentar registrar la venta directa.');
    } finally {
      setSubmitting(false);
    }
  };

  const totalAmount = selectedNumbers.length * unitPrice;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="bg-surface rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Plus className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-slate-900 text-base sm:text-lg leading-tight">
                Agregar Números a Comprador
              </h3>
              <p className="text-xs text-slate-500">
                Venta directa asociada a su ficha existente sin duplicar datos.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={submitting} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg" aria-label="Cerrar modal">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 flex items-center justify-between flex-wrap gap-2 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-4 h-4 text-brand-link shrink-0" />
            <div className="min-w-0">
              <span className="font-bold text-slate-900 block truncate">{buyer.name}</span>
              <span className="text-slate-500 font-mono inline-flex items-center gap-1">
                <Phone className="w-3 h-3 text-emerald-600" />
                {buyer.phone || 'Sin teléfono'}
              </span>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-brand-50 text-brand-link border border-brand-200 font-semibold">
            Actuales: {buyer.total_numbers} nro(s)
          </span>
        </div>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {conflictNumbers.length > 0 && (
              <button type="button" onClick={removeConflictNumbers} className="text-xs font-bold text-red-800 underline hover:text-red-950 block ml-auto">
                Quitar números ocupados y continuar
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Números a Agregar (separados por coma, espacio o salto de línea)
            </label>
            <div className="flex gap-2 items-start">
              <textarea
                ref={inputRef}
                rows={2}
                placeholder="Ej: 15, 780, 24500..."
                value={numbersInput}
                onChange={(e) => setNumbersInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleAddManualNumbers();
                  }
                }}
                className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono focus:ring-2 focus:ring-brand-500 focus:outline-none resize-none"
              />
              <button type="button" onClick={handleAddManualNumbers} className="bg-night-800 hover:bg-night-700 border border-night-700 text-white font-semibold px-4 py-2.5 rounded-xl text-xs transition shrink-0">
                Agregar
              </button>
            </div>

            <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
              <span className="text-xs text-slate-500 flex items-center gap-1 mr-1">
                <Shuffle className="w-3.5 h-3.5" /> Al azar libres:
              </span>
              {[1, 2, 5, 10].map((qty) => (
                <button
                  key={qty}
                  type="button"
                  disabled={randomLoading || submitting}
                  onClick={() => handleRandomSelect(qty)}
                  className="text-xs bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 font-bold px-2.5 py-1 rounded-lg transition"
                >
                  +{qty}{qty === 1 ? ' al azar' : ''}
                </button>
              ))}
            </div>
          </div>

          <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                <Ticket className="w-3.5 h-3.5 text-brand-link" />
                Números a asignar ({selectedNumbers.length}):
              </span>
              {selectedNumbers.length > 0 && (
                <button type="button" onClick={() => setSelectedNumbers([])} className="text-red-600 dark:text-red-400 hover:underline font-medium">
                  Quitar todos
                </button>
              )}
            </div>

            {selectedNumbers.length === 0 ? (
              <p className="text-xs text-slate-400 py-1">Todavía no seleccionaste números nuevos.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {selectedNumbers.map((num) => (
                  <span key={num} className="inline-flex items-center gap-1 bg-brand-100 text-slate-900 border border-brand-200 px-2 py-0.5 rounded-lg font-mono text-xs font-bold">
                    {formatTicketNumber(num)}
                    <button type="button" onClick={() => removeNumber(num)} className="hover:text-red-700" title={`Quitar ${formatTicketNumber(num)}`}>
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-500">{selectedNumbers.length} × {formatCurrency(unitPrice)}</span>
              <span className="text-sm font-black text-brand-link">Total a cobrar: {formatCurrency(totalAmount)}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Medio de Pago</label>
              <div className="grid grid-cols-2 gap-2">
                <label className={`flex items-center gap-1.5 p-2 border rounded-xl cursor-pointer text-xs font-medium ${paymentMethod === 'cash' ? 'border-brand-600 bg-brand-50 text-slate-900 font-bold' : 'border-slate-200'}`}>
                  <input type="radio" name="quick_pm" checked={paymentMethod === 'cash'} onChange={() => setPaymentMethod('cash')} />
                  <Banknote className="w-3.5 h-3.5 text-brand-link" />
                  <span>Efectivo</span>
                </label>
                <label className={`flex items-center gap-1.5 p-2 border rounded-xl cursor-pointer text-xs font-medium ${paymentMethod === 'transfer' ? 'border-brand-600 bg-brand-50 text-slate-900 font-bold' : 'border-slate-200'}`}>
                  <input type="radio" name="quick_pm" checked={paymentMethod === 'transfer'} onChange={() => setPaymentMethod('transfer')} />
                  <Landmark className="w-3.5 h-3.5 text-brand-link" />
                  <span>Transferencia</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Estado de Pago</label>
              <div className="grid grid-cols-2 gap-2">
                <label className={`flex items-center gap-1.5 p-2 border rounded-xl cursor-pointer text-xs font-medium ${isPaid ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-bold' : 'border-slate-200'}`}>
                  <input type="radio" name="quick_paid" checked={isPaid} onChange={() => setIsPaid(true)} />
                  <span>✓ Pagado</span>
                </label>
                <label className={`flex items-center gap-1.5 p-2 border rounded-xl cursor-pointer text-xs font-medium ${!isPaid ? 'border-amber-600 bg-amber-50 text-amber-900 font-bold' : 'border-slate-200'}`}>
                  <input type="radio" name="quick_paid" checked={!isPaid} onChange={() => setIsPaid(false)} />
                  <span>⏳ Pendiente</span>
                </label>
              </div>
            </div>
          </div>

          <input
            type="text"
            placeholder="Notas internas opcionales (ej: abonó en mano)..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-brand-500 focus:outline-none"
          />

          <div className="pt-1 flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} disabled={submitting} className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs transition">
              Cancelar
            </button>
            <button type="submit" disabled={submitting || selectedNumbers.length === 0} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs transition shadow disabled:opacity-50 inline-flex items-center gap-1.5">
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>{submitting ? 'Guardando...' : `Confirmar (${selectedNumbers.length} nro${selectedNumbers.length === 1 ? '' : 's'})`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
