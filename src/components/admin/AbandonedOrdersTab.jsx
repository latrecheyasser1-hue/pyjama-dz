import React, { useState, useMemo } from 'react';
import { ShoppingCart, Phone, MessageCircle, ArrowRightCircle, Trash2, Search, MapPin, Clock, RefreshCw, CheckCircle2, Copy, Package } from 'lucide-react';
import { formatPrice } from '../../utils/formatUtils';
import { showToast } from '../../utils/toast';

function formatRelativeTimeAr(dateInput) {
  const ts = new Date(dateInput || 0).getTime();
  if (!ts || isNaN(ts)) return 'حديثاً';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'الآن';
  if (diffMin < 60) return `منذ ${diffMin} د`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `منذ ${diffHours} سا`;
  const diffDays = Math.floor(diffHours / 24);
  return `منذ ${diffDays} يوم`;
}

function buildWhatsAppFollowupUrl(order) {
  const digits = String(order?.phone || '').replace(/\D/g, '');
  const waPhone = digits.startsWith('213')
    ? digits
    : (digits.startsWith('0') ? '213' + digits.slice(1) : '213' + digits);
  const namePart = order?.clientName ? ` ${order.clientName}` : '';
  const prodPart = order?.product ? ` (${order.product})` : '';
  const msg = `السلام عليكم${namePart} 🌸 لاحظنا أنك بدأت طلبية في متجر Pyjama DZ${prodPart} ولم تكملها، هل تحتاج أي مساعدة في اختيار المقاس أو تأكيد التوصيل؟ نحن في خدمتك!`;
  return `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`;
}

/**
 * Dedicated admin view for incomplete / abandoned checkouts captured before submission.
 */
export default function AbandonedOrdersTab({
  abandonedOrders = [],
  products = [],
  onResendCodPilot,
  onDeleteOrder,
  onRefreshOrders
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [resendingId, setResendingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return abandonedOrders;
    return abandonedOrders.filter(o => {
      const hay = `${o.clientName || ''} ${o.phone || ''} ${o.wilaya || ''} ${o.commune || ''} ${o.product || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [abandonedOrders, searchQuery]);

  const totalPotentialValue = useMemo(
    () => abandonedOrders.reduce((sum, o) => sum + Number(o.price || 0), 0),
    [abandonedOrders]
  );

  const findProductRef = (order) => {
    const firstItem = Array.isArray(order?.items) && order.items[0];
    if (firstItem?.productId) {
      const matchById = products.find(p => String(p.id) === String(firstItem.productId));
      if (matchById) return matchById;
    }
    const cleanTitle = String(firstItem?.product || order?.product || '').replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
    if (!cleanTitle) return null;
    return products.find(p => String(p?.title || '').trim().toLowerCase() === cleanTitle) || null;
  };

  const handlePushCodPilot = async (order) => {
    if (!onResendCodPilot || resendingId) return;
    setResendingId(order.id);
    try {
      await onResendCodPilot(order.id, true);
    } finally {
      setResendingId(null);
    }
  };

  return (
    <div style={{ direction: 'rtl', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Top Header & KPI Bar */}
      <div style={{
        background: 'white',
        borderRadius: '18px',
        padding: '20px 24px',
        boxShadow: '0 4px 16px rgba(0,0,0,0.04)',
        border: '1px solid #F1ECE1',
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '16px'
      }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.45rem', fontWeight: 900, color: 'var(--burgundy-dark)', display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span>🛒 الطلبيات غير المكتملة (المتروكة)</span>
            <span style={{
              background: '#FFF7ED',
              color: '#C2410C',
              border: '1.5px solid #FED7AA',
              padding: '2px 12px',
              borderRadius: '9999px',
              fontSize: '0.88rem',
              fontWeight: 900
            }}>
              {abandonedOrders.length}
            </span>
          </h1>
          <p style={{ margin: '6px 0 0', color: '#64748B', fontSize: '0.9rem', fontWeight: 600 }}>
            زبائن عمروا استمارة الطلب برقم الهاتف ولم يضغطوا على تأكيد الطلب — تواصل معهم هاتفياً أو عبر الواتساب لإتمام البيع.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{
            background: '#FFFBEB',
            border: '1.5px solid #FDE68A',
            borderRadius: '12px',
            padding: '8px 14px',
            textAlign: 'center'
          }}>
            <div style={{ fontSize: '0.72rem', color: '#B45309', fontWeight: 800 }}>قيمة المبيعات المحتملة</div>
            <div style={{ fontSize: '1.1rem', color: '#92400E', fontWeight: 900, direction: 'ltr' }}>
              {formatPrice(totalPotentialValue)} DA
            </div>
          </div>

          {onRefreshOrders && (
            <button
              type="button"
              onClick={onRefreshOrders}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '10px 14px',
                borderRadius: '12px',
                border: '1.5px solid #CBD5E1',
                background: '#F8FAFC',
                color: '#334155',
                fontWeight: 800,
                fontSize: '0.86rem',
                cursor: 'pointer'
              }}
            >
              <RefreshCw size={16} />
              <span>تحديث</span>
            </button>
          )}
        </div>
      </div>

      {/* Search Bar */}
      <div style={{ position: 'relative', maxWidth: '480px' }}>
        <Search size={18} color="#94A3B8" style={{ position: 'absolute', right: '14px', top: '50%', transform: 'translateY(-50%)' }} />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="ابحث بالاسم، رقم الهاتف، الولاية أو المنتج..."
          style={{
            width: '100%',
            padding: '12px 42px 12px 16px',
            borderRadius: '14px',
            border: '1.5px solid #CBD5E1',
            background: 'white',
            fontSize: '0.94rem',
            fontWeight: 700,
            outline: 'none',
            boxSizing: 'border-box'
          }}
        />
      </div>

      {/* Abandoned Orders List */}
      {filteredOrders.length === 0 ? (
        <div style={{
          background: 'white',
          borderRadius: '18px',
          padding: '60px 20px',
          textAlign: 'center',
          color: '#64748B',
          border: '1.5px dashed #CBD5E1'
        }}>
          <ShoppingCart size={52} color="#CBD5E1" style={{ margin: '0 auto 14px' }} />
          <h3 style={{ margin: '0 0 6px', fontSize: '1.15rem', fontWeight: 800, color: '#334155' }}>
            {searchQuery.trim() ? 'لا توجد نتائج مطابقة للبحث' : 'لا توجد أي طلبيات متروكة حالياً'}
          </h3>
          <p style={{ margin: 0, fontSize: '0.88rem' }}>
            عندما يبدأ أي زبون بكتابة رقمه في الفورمولار ويغادر دون تأكيد، سيظهر هنا فوراً.
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '16px' }}>
          {filteredOrders.map(order => {
            const prodRef = findProductRef(order);
            const firstItem = Array.isArray(order.items) && order.items[0] ? order.items[0] : null;
            const displayColor = firstItem?.color || 'غير محدد';
            const displaySize = firstItem?.size || 'غير محدد';
            const itemSku = firstItem?.sku || firstItem?.barcode || prodRef?.sku || prodRef?.barcode || '';
            const prodImg = prodRef?.images?.[0] || prodRef?.image || '';
            const cpMeta = firstItem?._cp || {};
            const isSentToCodPilot = Boolean(cpMeta.sent);
            const cpError = cpMeta.error || '';

            const cleanDigits = String(order.phone || '').replace(/\D/g, '');
            const isResending = resendingId === order.id;

            return (
              <div
                key={order.id}
                style={{
                  background: 'white',
                  borderRadius: '18px',
                  padding: '18px',
                  border: '1.5px solid #FED7AA',
                  boxShadow: '0 4px 16px rgba(249, 115, 22, 0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px'
                }}
              >
                {/* Header: Customer & Time */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 900, color: '#1E293B' }}>
                      {order.clientName?.trim() || 'زبون لم يكتب الاسم'}
                    </h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                      <span style={{ fontWeight: 900, color: '#C2410C', fontSize: '1rem', direction: 'ltr' }}>
                        {order.phone}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(order.phone || '');
                          showToast('تم نسخ رقم الهاتف', 'success');
                        }}
                        title="نسخ الرقم"
                        style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '6px', padding: '3px 6px', cursor: 'pointer', display: 'inline-flex', color: '#64748B' }}
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                  </div>

                  <div style={{ textAlign: 'left', flexShrink: 0 }}>
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      background: '#FFF7ED',
                      color: '#C2410C',
                      border: '1px solid #FED7AA',
                      padding: '3px 10px',
                      borderRadius: '20px',
                      fontSize: '0.75rem',
                      fontWeight: 800
                    }}>
                      <Clock size={12} />
                      {formatRelativeTimeAr(order.created_at || order.date)}
                    </span>
                    <div style={{ fontSize: '0.7rem', color: '#94A3B8', marginTop: '4px' }}>
                      {order.created_at || order.date
                        ? new Date(order.created_at || order.date).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                        : ''}
                    </div>
                  </div>
                </div>

                {/* Product Summary */}
                <div style={{
                  display: 'flex',
                  gap: '12px',
                  alignItems: 'center',
                  background: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  borderRadius: '12px',
                  padding: '10px'
                }}>
                  {prodImg ? (
                    <img src={prodImg} alt={order.product || ''} style={{ width: '54px', height: '64px', borderRadius: '8px', objectFit: 'cover', flexShrink: 0 }} />
                  ) : (
                    <div style={{ width: '54px', height: '64px', borderRadius: '8px', background: '#E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <Package size={22} color="#64748B" />
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: '0.9rem', color: '#1E293B', lineHeight: 1.4 }}>
                      {order.product || 'منتج غير محدد'}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px', fontSize: '0.78rem', fontWeight: 700, color: '#475569' }}>
                      <span>اللون: <strong style={{ color: displayColor === 'غير محدد' ? '#DC2626' : '#1E293B' }}>{displayColor}</strong></span>
                      <span>•</span>
                      <span>المقاس: <strong style={{ color: displaySize === 'غير محدد' ? '#DC2626' : '#1E293B' }}>{displaySize}</strong></span>
                      {itemSku && (
                        <>
                          <span>•</span>
                          <span style={{ fontFamily: 'monospace', color: '#4338CA', direction: 'ltr' }}>SKU: {itemSku}</span>
                        </>
                      )}
                    </div>
                    <div style={{ marginTop: '4px', fontWeight: 900, fontSize: '0.95rem', color: 'var(--burgundy)', direction: 'ltr', textAlign: 'right' }}>
                      {formatPrice(order.price || 0)} DA
                    </div>
                  </div>
                </div>

                {/* Location & Delivery Info */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '0.8rem', fontWeight: 700, color: '#475569' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#F1F5F9', padding: '4px 10px', borderRadius: '8px' }}>
                    <MapPin size={13} color="#64748B" />
                    {order.wilaya || 'الولاية غير محددة'}{order.commune ? ` — ${order.commune}` : ''}
                  </span>
                  <span style={{ background: '#F1F5F9', padding: '4px 10px', borderRadius: '8px' }}>
                    🚚 {order.deliveryCompany && order.deliveryCompany !== 'غير محدد' ? order.deliveryCompany.toUpperCase() : 'شركة غير محددة'}
                  </span>
                  <span style={{ background: '#F1F5F9', padding: '4px 10px', borderRadius: '8px' }}>
                    📍 {order.deliveryMode && order.deliveryMode !== 'غير محدد' ? order.deliveryMode : 'نوع التوصيل غير محدد'}
                  </span>
                </div>

                {/* Contact Actions: Phone + WhatsApp */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <a
                    href={`tel:${cleanDigits}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '10px',
                      borderRadius: '10px',
                      background: '#EFF6FF',
                      color: '#1D4ED8',
                      border: '1px solid #BFDBFE',
                      fontWeight: 800,
                      fontSize: '0.86rem',
                      textDecoration: 'none'
                    }}
                  >
                    <Phone size={15} />
                    <span>اتصال بالزبون</span>
                  </a>

                  <a
                    href={buildWhatsAppFollowupUrl(order)}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '10px',
                      borderRadius: '10px',
                      background: '#ECFDF5',
                      color: '#047857',
                      border: '1px solid #A7F3D0',
                      fontWeight: 800,
                      fontSize: '0.86rem',
                      textDecoration: 'none'
                    }}
                  >
                    <MessageCircle size={15} />
                    <span>مراسلة واتساب</span>
                  </a>
                </div>

                {/* CodPilot Sync Status & Actions Row */}
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', paddingTop: '6px', borderTop: '1px dashed #E2E8F0' }}>
                  {isSentToCodPilot ? (
                    <div style={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '8px 12px',
                      borderRadius: '10px',
                      background: '#ECFDF5',
                      border: '1px solid #A7F3D0',
                      color: '#065F46',
                      fontWeight: 800,
                      fontSize: '0.82rem'
                    }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <CheckCircle2 size={15} />
                        وصلت لـ CodPilot {cpMeta.codpilotTracking ? `(${cpMeta.codpilotTracking})` : ''}
                      </span>
                      <button
                        type="button"
                        disabled={isResending}
                        onClick={() => handlePushCodPilot(order)}
                        title="إعادة الإرسال لـ CodPilot"
                        style={{ background: 'white', border: '1px solid #A7F3D0', borderRadius: '6px', padding: '4px 8px', fontSize: '0.74rem', fontWeight: 800, color: '#047857', cursor: 'pointer' }}
                      >
                        {isResending ? '...' : '🔄 إعادة'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isResending}
                      onClick={() => handlePushCodPilot(order)}
                      title={cpError || 'إرسال الطلبية المتروكة إلى CodPilot'}
                      style={{
                        flex: 1,
                        minWidth: '170px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        border: 'none',
                        background: cpError ? '#D97706' : '#4F46E5',
                        color: 'white',
                        fontWeight: 800,
                        fontSize: '0.84rem',
                        cursor: isResending ? 'wait' : 'pointer',
                        opacity: isResending ? 0.7 : 1
                      }}
                    >
                      <ArrowRightCircle size={16} />
                      <span>{isResending ? 'جاري الإرسال...' : (cpError ? '⚠️ إعادة المحاولة لـ CodPilot' : '🚀 إرسال إلى CodPilot')}</span>
                    </button>
                  )}

                  {confirmDeleteId === order.id ? (
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteOrder?.(order.id);
                          setConfirmDeleteId(null);
                          showToast('🗑️ تم حذف الطلبية غير المكتملة', 'info');
                        }}
                        style={{ padding: '10px 12px', borderRadius: '10px', border: 'none', background: '#DC2626', color: 'white', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
                      >
                        تأكيد
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        style={{ padding: '10px 10px', borderRadius: '10px', border: '1px solid #CBD5E1', background: '#F8FAFC', color: '#475569', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                      >
                        إلغاء
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(order.id)}
                      title="حذف الطلبية غير المكتملة"
                      style={{
                        padding: '10px 12px',
                        borderRadius: '10px',
                        border: '1px solid #FECACA',
                        background: '#FEF2F2',
                        color: '#DC2626',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
