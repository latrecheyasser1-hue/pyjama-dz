import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { ALGERIA_WILAYAS, DEFAULT_CATEGORIES, INITIAL_PRODUCTS } from '../data/mockData';
import { ALGERIA_WILAYAS_COMMUNES, getCommunesForWilaya } from '../data/algeriaCities';
import { CHLEF_DELIVERY_RATES } from '../data/algeriaDeliveryRates';
import { YALIDINE_AGENCIES, getAgenciesForWilaya } from '../data/yalidineAgencies';
import { ZR_AGENCIES, getZRAgenciesForWilaya } from '../data/zrAgencies';
import { showToast } from '../utils/toast';
import { sanitizeAlgerianPhone, isValidAlgerianPhone } from '../utils/phoneUtils';
import { supabase } from '../lib/supabaseClient';
import { ShoppingBag, Sparkles, ShieldCheck, Truck, PhoneCall, CheckCircle2, ArrowRight, Lock, MapPin, ShoppingCart, X, Plus, Minus, Trash2, Check, Heart, Star, Search, User, Bell, AlertTriangle, Menu, ChevronRight, Home, Grid, MessageCircle, FileText, ChevronDown, ChevronUp, Building2, Camera, Image as ImageIcon } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import DeliveryTariffsModal from './DeliveryTariffsModal';
import ExchangeModal from './ExchangeModal';
import CustomerAccountPage from './CustomerAccountPage';
import CustomerDashboardPage from './CustomerDashboardPage';
import ProductReviewsSection from './ProductReviewsSection';
import VirtualTryOnModal from './VirtualTryOnModal';
import { getCurrentCustomer, setCustomerSession, fetchCustomerProfile, saveCustomerWishlist, fetchCustomerWishlist } from '../services/customerService';
import { useUser, useClerk } from '@clerk/clerk-react';
import { formatPrice } from '../utils/formatUtils';
import { IMAGE_FILE_ACCEPT, isSupportedImageFile, prepareImageForUpload } from '../utils/imageUpload';
import { buildCategoryPath, buildProductPath, parseStorefrontUrl } from '../utils/storeUrl';
import { trackMetaAddToCart, trackMetaPurchase } from '../utils/metaPixel';
import InstagramReelsStrip from './InstagramReelsStrip';
const findCategoryMatch = (prodCategory, categoriesList) => {
  if (!prodCategory || !Array.isArray(categoriesList)) return null;
  const pCat = String(prodCategory).toLowerCase().trim();
  if (!pCat) return null;

  // 1. Exact ID or Title match
  const exact = categoriesList.find(c => c && typeof c === 'object' && (
    (c.id && c.id.toLowerCase() === pCat) ||
    (c.title && c.title.toLowerCase().trim() === pCat) ||
    (c.name && c.name.toLowerCase().trim() === pCat)
  ));
  if (exact) return exact;

  // 2. Prefix / Slug match (e.g. 'bligha' matches 'bligha-mv2f70hu', 'pyjamas' matches 'pyjamas-95')
  const prefixMatch = categoriesList.find(c => c && typeof c === 'object' && c.id && (
    c.id.toLowerCase().startsWith(pCat + '-') ||
    pCat.startsWith(c.id.toLowerCase().split('-')[0])
  ));
  if (prefixMatch) return prefixMatch;

  // 3. Normalized keyword alias dictionary across all Algerian boutique collections
  const aliasRules = [
    { keys: ['satin', 'coton', 'pyjama', 'pyjamas', 'nuisette', 'sommeil', 'nuit'], target: ['pyjama'] },
    { keys: ['mariee', 'abayas', 'abaya', 'robe', 'robes', 'soiree'], target: ['robe', 'mari'] },
    { keys: ['ensemble', 'ensembles', 'set'], target: ['ensemble'] },
    { keys: ['djebba', 'jbeb', 'katifa', 'qatifa', 'gandoura'], target: ['katifa', 'jbeb', 'djebba', 'qatifa'] },
    { keys: ['chemise', 'chemises', 'chemisier'], target: ['chemise'] },
    { keys: ['pantalon', 'pantalons', 'legging'], target: ['pantalon'] },
    { keys: ['short', 'shorte', 'shorts'], target: ['short'] },
    { keys: ['jupe', 'jupes'], target: ['jupe'] },
    { keys: ['t-shirt', 'tshirt', 't shirt', 'top'], target: ['t-shirt', 'tshirt'] },
    { keys: ['gardigan', 'cardigan', 'gilet', 'pull'], target: ['gardigan', 'cardigan'] },
    { keys: ['bligha', 'babouche', 'babouches'], target: ['bligha'] },
    { keys: ['mule', 'mules', 'les mules'], target: ['mule'] },
    { keys: ['pantoufl', 'pantoufle', 'pantoufles', 'chausson'], target: ['pantoufl'] },
    { keys: ['ballerine', 'ballerines', 'ballghine'], target: ['ballerine', 'ballghine'] },
    { keys: ['sac', 'sacs', 'pochette'], target: ['sac'] },
    { keys: ['shoes', 'basquet', 'basket', 'sneakers'], target: ['shoes', 'basquet', 'basket'] },
    { keys: ['accessoire', 'accessoires', 'bijoux'], target: ['accessoire'] },
  ];

  for (const rule of aliasRules) {
    const isTriggered = rule.keys.some(k => pCat === k || pCat.includes(k));
    if (isTriggered) {
      const matched = categoriesList.find(c => {
        if (!c || typeof c !== 'object') return false;
        const cId = (c.id || '').toLowerCase();
        const cTitle = (c.title || c.name || '').toLowerCase();
        return rule.target.some(t => cId.includes(t) || cTitle.includes(t));
      });
      if (matched) return matched;
    }
  }

  return null;
};

export const isProductHiddenFromStore = (product) => {
  if (!product) return false;
  // 1. Authoritative: Description metadata takes highest priority
  if (product.description && typeof product.description === 'string' && product.description.includes('|||')) {
    try {
      const meta = JSON.parse(product.description.split('|||')[1] || '{}');
      if (meta.isHidden === true || meta.hidden === true || meta.isActiveOnWebsite === false) {
        return true;
      }
      if (meta.isHidden === false || meta.hidden === false || meta.isActiveOnWebsite === true) {
        return false;
      }
    } catch (e) {}
  }
  // 2. Direct boolean properties fallback
  if (product.isHidden === true || product.is_hidden === true) return true;
  if (product.isActiveOnWebsite === false || product.is_active === false) return true;
  return false;
};

const getProductDisplayCategory = (prodCategory, categoriesList) => {
  const match = findCategoryMatch(prodCategory, categoriesList);
  return match ? (match.title || match.name || prodCategory || 'Pyjama DZ') : (prodCategory || 'Pyjama DZ');
};

const getProductCategoryGroupId = (prodCategory, categoriesList) => {
  const match = findCategoryMatch(prodCategory, categoriesList);
  return match ? match.id : prodCategory;
};


const DeliveryTariffsPageContent = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedWilaya, setExpandedWilaya] = useState(null);

  const filteredWilayas = useMemo(() => {
    if (!searchQuery.trim()) return CHLEF_DELIVERY_RATES;
    const q = searchQuery.toLowerCase().trim();
    return CHLEF_DELIVERY_RATES.filter(w => 
      w.code.includes(q) || 
      w.name.toLowerCase().includes(q) || 
      w.nameAr.includes(q)
    );
  }, [searchQuery]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Live Search Input */}
      <div>
        <div style={{ position: 'relative' }}>
          <Search size={20} color="#94A3B8" style={{ position: 'absolute', right: '16px', top: '50%', transform: 'translateY(-50%)' }} />
          <input 
            type="text"
            placeholder="ابحث عن ولايتك بالاسم أو الرقم (ex: 16, Alger, Oran, الشلف...)"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              width: '100%',
              padding: '16px 48px 16px 20px',
              borderRadius: '16px',
              border: '2px solid #E2E8F0',
              fontSize: '1rem',
              fontWeight: 800,
              outline: 'none',
              boxSizing: 'border-box',
              boxShadow: '0 4px 12px rgba(0,0,0,0.02)',
              transition: 'all 0.2s'
            }}
          />
        </div>
      </div>

      {/* Wilayas Accordion List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {filteredWilayas.map((wilaya) => {
          const isExpanded = expandedWilaya === wilaya.code;
          return (
            <div 
              key={wilaya.code}
              style={{
                border: isExpanded ? '2px solid #E11D48' : '1px solid #E2E8F0',
                borderRadius: '18px',
                overflow: 'hidden',
                background: '#FFFFFF',
                boxShadow: isExpanded ? '0 10px 25px rgba(225, 29, 72, 0.08)' : '0 2px 8px rgba(0,0,0,0.02)',
                transition: 'all 0.2s ease'
              }}
            >
              <button
                type="button"
                onClick={() => setExpandedWilaya(isExpanded ? null : wilaya.code)}
                style={{
                  width: '100%',
                  padding: '16px 20px',
                  background: isExpanded ? '#FFF1F2' : '#FFFFFF',
                  border: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  textAlign: 'right'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                  <span style={{ background: '#800020', color: '#FFF', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.9rem', fontWeight: 900 }}>
                    {wilaya.code}
                  </span>
                  <span style={{ fontSize: '1.08rem', fontWeight: 900, color: '#1E293B' }}>
                    {wilaya.code} - {wilaya.name} ({wilaya.nameAr})
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <span style={{ fontSize: '0.82rem', background: '#F1F5F9', padding: '5px 12px', borderRadius: '9999px', color: '#475569', fontWeight: 800 }}>
                    {wilaya.options.length} خيارات توصيل
                  </span>
                  {isExpanded ? <ChevronUp size={20} color="#E11D48" /> : <ChevronDown size={20} color="#64748B" />}
                </div>
              </button>

              {/* Options Details Grid */}
              {isExpanded && (
                <div style={{ padding: '20px', borderTop: '1px dashed #FDA4AF', background: '#FAFAFA' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                    {wilaya.options.map((opt, idx) => (
                      <div 
                        key={idx}
                        style={{
                          background: '#FFFFFF',
                          padding: '16px',
                          borderRadius: '14px',
                          border: '1px solid #E2E8F0',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                          boxShadow: '0 4px 10px rgba(0,0,0,0.03)'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.9rem', fontWeight: 900, color: opt.provider.includes('Yalidine') ? '#800020' : '#0284C7' }}>
                            {opt.provider}
                          </span>
                          <span style={{ fontSize: '0.78rem', padding: '3px 10px', borderRadius: '6px', background: opt.type === 'À domicile' ? '#FEF2F2' : '#F0F9FF', color: opt.type === 'À domicile' ? '#991B1B' : '#075985', fontWeight: 800 }}>
                            {opt.type === 'À domicile' ? '🏠 المنزل' : '🏢 المكتب (Stopdesk)'}
                          </span>
                        </div>

                        <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#E11D48', margin: '4px 0 2px' }}>
                          {opt.price} DA
                        </div>

                        <span style={{ fontSize: '0.82rem', color: '#64748B', lineHeight: 1.4 }}>
                          {opt.note}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const getProductTotalStock = (product) => {
  if (!product) return 0;
  if (Array.isArray(product.colorVariants) && product.colorVariants.length > 0) {
    let total = 0;
    product.colorVariants.forEach(cv => {
      if (cv.stock && typeof cv.stock === 'object') {
        Object.values(cv.stock).forEach(qty => {
          total += Number(qty || 0);
        });
      }
    });
    return total;
  }
  return Number(product.stock || 0);
};

function ProductCardItem({ product, onSelect, onCategorySelect, categoriesList, wishlist = [], onToggleWishlist, isHotSale = false }) {
  const isWishlisted = Array.isArray(wishlist) && wishlist.some(item => String(item.id) === String(product?.id));

  const allProductImages = useMemo(() => {
    let imgs = [];
    if (Array.isArray(product?.images)) {
      imgs = [...product.images];
    } else if (typeof product?.images === 'string') {
      try {
        const parsed = JSON.parse(product.images);
        if (Array.isArray(parsed)) imgs = parsed;
      } catch (e) {
        if (product.images.trim()) imgs = [product.images.trim()];
      }
    }
    
    // Include primary product.image if valid and not already in array
    if (product?.image && typeof product.image === 'string' && product.image.trim()) {
      const trimmedMain = product.image.trim();
      if (!imgs.includes(trimmedMain)) {
        imgs.unshift(trimmedMain);
      }
    }
    
    // Include color variants images if available
    let variants = product?.colorVariants;
    if (typeof variants === 'string') {
      try { variants = JSON.parse(variants); } catch (e) { variants = []; }
    }
    if (Array.isArray(variants)) {
      variants.forEach(cv => {
        if (cv && typeof cv.image === 'string' && cv.image.trim() && !imgs.includes(cv.image.trim())) {
          imgs.push(cv.image.trim());
        }
      });
    }

    // Clean up empty strings and deduplicate
    imgs = Array.from(new Set(imgs.filter(url => url && typeof url === 'string' && url.trim().length > 0)));

    return imgs.length > 0 ? imgs : [product?.image || ''];
  }, [product?.images, product?.image, product?.colorVariants]);

  const [currentImgIdx, setCurrentImgIdx] = useState(0);
  const sliderRef = useRef(null);
  const touchStartXRef = useRef(0);
  const touchStartYRef = useRef(0);
  const isDraggingRef = useRef(false);

  useEffect(() => {
    if (allProductImages.length <= 1 || !sliderRef.current) return;
    const container = sliderRef.current;
    
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.getAttribute('data-slide-index'));
            if (!isNaN(idx)) {
              setCurrentImgIdx(idx);
            }
          }
        });
      },
      {
        root: container,
        threshold: 0.51
      }
    );

    const slides = container.querySelectorAll('[data-slide-index]');
    slides.forEach((slide) => observer.observe(slide));

    return () => {
      observer.disconnect();
    };
  }, [allProductImages.length]);

  const handleTouchStart = (e) => {
    if (e.touches && e.touches[0]) {
      touchStartXRef.current = e.touches[0].clientX;
      touchStartYRef.current = e.touches[0].clientY;
      isDraggingRef.current = false;
    }
  };

  const handleTouchMove = (e) => {
    if (e.touches && e.touches[0]) {
      const diffX = Math.abs(e.touches[0].clientX - touchStartXRef.current);
      if (diffX > 10) {
        isDraggingRef.current = true;
      }
    }
  };

  const handleTouchEnd = () => {
    setTimeout(() => {
      isDraggingRef.current = false;
    }, 120);
  };

  const handleCardClick = (e) => {
    if (isDraggingRef.current) {
      e.stopPropagation();
      return;
    }
    onSelect(product);
  };

  const handleSliderScroll = (e) => {
    const el = e.currentTarget;
    if (!el) return;
    const width = el.offsetWidth;
    if (width > 0) {
      const scrollPos = Math.abs(el.scrollLeft);
      const idx = Math.min(
        allProductImages.length - 1,
        Math.max(0, Math.round(scrollPos / width))
      );
      if (idx !== currentImgIdx) {
        setCurrentImgIdx(idx);
      }
    }
  };

  const hasPromo = Boolean(product?.oldPrice && Number(product.oldPrice) > Number(product?.price || 0));

  const isHotSaleItem = Boolean(
    isHotSale ||
    product?.isHotSale ||
    product?.is_hot_sale ||
    product?.hot_sale ||
    (typeof product?.badge === 'string' && /hot\s*sale|top\s*vente|الأكثر\s*مبيع/i.test(product.badge)) ||
    product?.category === 'hot_sale' ||
    product?.category === 'hot'
  );

  return (
    <div className="wd-product product-card" onClick={handleCardClick} style={{ cursor: 'pointer' }}>
      <div 
        className="product-image-container" 
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{ position: 'relative', overflow: 'hidden', touchAction: allProductImages.length > 1 ? 'pan-x pan-y' : 'pan-y' }}
      >
        {/* Wishlist Button (Mazyoud style) */}
        <button 
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (onToggleWishlist) onToggleWishlist(product);
          }}
          className={`wd-wishlist-btn ${isWishlisted ? 'active' : ''}`}
          title="Ajouter aux favoris"
        >
          <Heart size={18} fill={isWishlisted ? "#E53935" : "none"} color={isWishlisted ? "#E53935" : "#666666"} />
        </button>

        {/* Top-Left Badge: Animated Hot Sale ("trooh oo tjii") or Promo */}
        {isHotSaleItem ? (
          <div className="badge-hot-sale-animated" style={{ position: 'absolute', top: 14, left: 14, zIndex: 10 }}>
            <span className="hot-sale-flame">🔥</span>
            <span>HOT SALE</span>
          </div>
        ) : hasPromo ? (
          <span className="badge-tag badge-promo" style={{ position: 'absolute', top: 14, left: 14, zIndex: 10 }}>
            Promo
          </span>
        ) : null}

        {allProductImages.length > 1 ? (
          <>
            <div 
              ref={sliderRef}
              className="product-images-slider"
              onScroll={handleSliderScroll}
              style={{ 
                display: 'flex', 
                overflowX: 'auto', 
                overflowY: 'hidden',
                touchAction: 'pan-x pan-y', 
                overscrollBehaviorX: 'contain',
                overscrollBehaviorY: 'none',
                scrollSnapType: 'x mandatory', 
                scrollBehavior: 'smooth', 
                WebkitOverflowScrolling: 'touch', 
                width: '100%', 
                height: '100%', 
                scrollbarWidth: 'none',
                msOverflowStyle: 'none'
              }}
            >
              {allProductImages.map((img, idx) => (
                <div 
                  key={idx} 
                  data-slide-index={idx}
                  style={{ 
                    flex: '0 0 100%', 
                    minWidth: '100%',
                    maxWidth: '100%',
                    scrollSnapAlign: 'start', 
                    scrollSnapStop: 'always',
                    height: '100%', 
                    position: 'relative',
                    touchAction: 'pan-x pan-y',
                    userSelect: 'none'
                  }}
                >
                  <img 
                    src={img || ''} 
                    alt={product?.title || ''} 
                    loading="lazy" 
                    decoding="async" 
                    className="product-image" 
                    draggable={false}
                    style={{ 
                      width: '100%', 
                      height: '100%', 
                      objectFit: 'cover',
                      userSelect: 'none',
                      WebkitUserDrag: 'none'
                    }} 
                  />
                </div>
              ))}
            </div>

            {/* Fixed Persistent Indicator Dots - Stays fixed in place, only active dot changes */}
            <div 
              style={{ 
                position: 'absolute', 
                bottom: 12, 
                left: 0, 
                right: 0, 
                display: 'flex', 
                justifyContent: 'center', 
                alignItems: 'center', 
                gap: '6px', 
                pointerEvents: 'none', 
                zIndex: 10 
              }}
            >
              {allProductImages.map((_, dotIdx) => (
                <div 
                  key={dotIdx} 
                  style={{ 
                    width: currentImgIdx === dotIdx ? 18 : 6, 
                    height: 6, 
                    borderRadius: 3, 
                    background: currentImgIdx === dotIdx ? '#FFFFFF' : 'rgba(255,255,255,0.45)', 
                    boxShadow: '0 1px 3px rgba(0,0,0,0.5)', 
                    transition: 'all 0.25s cubic-bezier(0.16, 1, 0.3, 1)' 
                  }} 
                />
              ))}
            </div>
          </>
        ) : (
          <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden', touchAction: 'pan-y' }}>
            <img 
              src={allProductImages[0] || ''} 
              alt={product?.title || ''} 
              loading="lazy" 
              decoding="async" 
              className="product-image" 
              draggable={false}
              style={{ 
                width: '100%', 
                height: '100%', 
                objectFit: 'cover',
                userSelect: 'none',
                WebkitUserDrag: 'none'
              }} 
            />
          </div>
        )}
      </div>

      <div className="product-info">
        <h3 className="product-title" style={{ fontSize: '1.15rem', marginBottom: '8px', fontWeight: 800 }}>
          {product?.title || ''}
        </h3>

        <div className="price-container" style={{ marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span className="price-current" style={{ fontSize: '1.3rem', fontWeight: 900, color: '#C8102E', direction: 'ltr', display: 'inline-block' }}>
            {formatPrice(product?.price)} DA
          </span>
          {hasPromo && (
            <span className="price-old" style={{ fontSize: '0.92rem', color: '#888888', textDecoration: 'line-through', direction: 'ltr', display: 'inline-block' }}>
              {formatPrice(product.oldPrice)} DA
            </span>
          )}
        </div>

        <button 
          onClick={(e) => {
            e.stopPropagation();
            onSelect(product);
          }}
          className="wd-add-to-cart-btn"
        >
          <ShoppingBag size={18} />
          <span>Choix des options / إضافة للسلة 🛍️</span>
        </button>
      </div>
    </div>
  );
}

const checkIsBureauDelivery = (deliveryMode) => {
  const m = (deliveryMode || '').toLowerCase();
  return m.includes('bureau') || m.includes('المكتب') || m.includes('مكتب');
};

const getDeliveryOfficesForWilaya = (wilaya, deliveryCompany) => {
  if (!wilaya) return [];
  const nameAr = wilaya.split('-')[1]?.trim() || wilaya;
  const isZR = (deliveryCompany || '').toLowerCase().includes('zr');

  if (isZR) {
    const zrHubs = getZRAgenciesForWilaya(wilaya);
    if (zrHubs && zrHubs.length > 0) {
      return zrHubs.map(h => `${h.name}`);
    }
    return [`مكتب ZR Express الرئيسي (${nameAr})`];
  }

  const yalAgencies = getAgenciesForWilaya(wilaya);
  if (yalAgencies && yalAgencies.length > 0) {
    return yalAgencies.map(a => `${a.name}`);
  }

  return [`مكتب ياليدين الرئيسي (${nameAr})`];
};

const computeShippingFees = ({ wilaya, deliveryMode, deliveryCompany, subtotal = 0 }) => {
  const isBureau = checkIsBureauDelivery(deliveryMode);
  if (Number(subtotal || 0) >= 10000) {
    return { isBureau, isFreeShipping: true, yalidineRate: 0, zrRate: 0, deliveryFee: 0 };
  }
  if (!wilaya) {
    return { isBureau, isFreeShipping: false, yalidineRate: 0, zrRate: 0, deliveryFee: 0 };
  }

  const codeMatch = wilaya.match(/^(\d{2})/);
  const wilayaCode = codeMatch ? codeMatch[1] : null;
  const wilayaRateData = CHLEF_DELIVERY_RATES.find(w => w.code === (wilayaCode || '16'));
  const targetType = isBureau ? 'Au bureau' : 'À domicile';

  const lookupRate = (providerKey) => {
    const opt = wilayaRateData?.options?.find(o => o.provider.toLowerCase().includes(providerKey) && o.type === targetType);
    return opt ? Number(opt.price || 0) : 0;
  };

  const yalidineRate = lookupRate('yalidine');
  const zrRate = lookupRate('zr');

  let deliveryFee = 0;
  const matchedWilaya = wilayaCode ? CHLEF_DELIVERY_RATES.find(w => w.code === wilayaCode) : null;
  if (matchedWilaya && Array.isArray(matchedWilaya.options) && deliveryMode && deliveryCompany) {
    const providerName = (deliveryCompany || '').toLowerCase().includes('zr') ? 'ZR Express' : 'Yalidine Express';
    const matchedOption = matchedWilaya.options.find(
      opt => opt.provider.toLowerCase() === providerName.toLowerCase() && opt.type === targetType
    );
    if (matchedOption) {
      deliveryFee = Number(matchedOption.price || 0);
    } else {
      const fallbackOption = matchedWilaya.options.find(opt => opt.type === targetType);
      deliveryFee = fallbackOption ? Number(fallbackOption.price || 0) : Number(matchedWilaya.options[0]?.price || 500);
    }
  }

  return { isBureau, isFreeShipping: false, yalidineRate, zrRate, deliveryFee };
};

/**
 * Shared delivery & customer checkout fields used by both the Cart Drawer and the Direct PDP Express Form.
 */
function DeliveryFormFields({
  clientName,
  setClientName,
  phone,
  setPhone,
  wilaya,
  setWilaya,
  commune,
  setCommune,
  availableCommunes,
  deliveryCompany,
  setDeliveryCompany,
  deliveryMode,
  setDeliveryMode,
  selectedOffice,
  setSelectedOffice,
  availableOfficesForWilaya,
  isBureauDelivery,
  yalidineRate,
  zrRate,
  deliveryFee,
  subtotal,
  itemsSummaryLabel,
  compact = false,
  onUserInteract = null
}) {
  const gapMb = compact ? '12px' : '18px';
  const inputPad = compact ? '10px 13px' : '12px 16px';
  const inputFont = compact ? '0.94rem' : '1rem';

  return (
    <div
      onInputCapture={() => onUserInteract?.()}
      onChangeCapture={() => onUserInteract?.()}
    >
      <div style={compact ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px', marginBottom: gapMb } : undefined}>
        <div className="form-group" style={{ marginBottom: compact ? 0 : gapMb }}>
          <label className="form-label" style={{ fontWeight: 700, fontSize: compact ? '0.84rem' : undefined }}>الإسم واللقب (Nom et Prénom) *</label>
          <input
            type="text"
            required
            placeholder="مثال: ياسمين بن علي"
            className="form-input"
            style={{ padding: inputPad, fontSize: inputFont, width: '100%', boxSizing: 'border-box' }}
            value={clientName}
            onChange={(e) => {
              setClientName(e.target.value);
              try { localStorage.setItem('customer_name', e.target.value); } catch (err) {}
            }}
          />
        </div>

        <div className="form-group" style={{ marginBottom: compact ? 0 : gapMb }}>
          <label className="form-label" style={{ fontWeight: 700, fontSize: compact ? '0.84rem' : undefined }}>رقم الهاتف (واتساب) *</label>
          <input
            type="tel"
            required
            placeholder={compact ? 'مثال: 0771335039' : 'مثال: 0771335039 (10 أرقام)'}
            className="form-input"
            style={{ padding: inputPad, fontSize: inputFont, direction: 'ltr', textAlign: 'left', width: '100%', boxSizing: 'border-box' }}
            value={phone}
            onChange={(e) => {
              const cleaned = sanitizeAlgerianPhone(e.target.value);
              setPhone(cleaned);
              try { localStorage.setItem('customer_phone', cleaned); } catch (err) {}
            }}
            maxLength={10}
          />
        </div>
      </div>

      <div style={compact ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px', marginBottom: gapMb } : undefined}>
        <div className="form-group" style={{ marginBottom: compact ? 0 : gapMb }}>
          <label className="form-label" style={{ fontWeight: 700, fontSize: compact ? '0.84rem' : undefined }}>الولاية (Wilaya) *</label>
          <select
            className="form-select"
            style={{ padding: inputPad, fontSize: inputFont, fontWeight: 700, width: '100%', boxSizing: 'border-box' }}
            value={wilaya}
            onChange={(e) => {
              setWilaya(e.target.value);
              try { localStorage.setItem('customer_wilaya', e.target.value); } catch (err) {}
            }}
          >
            {ALGERIA_WILAYAS.map(w => (
              <option key={w} value={w}>{w}</option>
            ))}
          </select>
        </div>

        <div className="form-group" style={{ marginBottom: compact ? 0 : gapMb }}>
          <label className="form-label" style={{ fontWeight: 700, fontSize: compact ? '0.84rem' : undefined }}>البلدية (Commune) *</label>
          <select
            className="form-select"
            style={{ padding: inputPad, fontSize: inputFont, width: '100%', boxSizing: 'border-box' }}
            value={commune}
            onChange={(e) => {
              setCommune(e.target.value);
              try { localStorage.setItem('customer_commune', e.target.value); } catch (err) {}
            }}
            required
          >
            {availableCommunes.length > 0 ? (
              availableCommunes.map(c => (
                <option key={c} value={c}>{c}</option>
              ))
            ) : (
              <option value={commune}>{commune || '-- اختر البلدية --'}</option>
            )}
          </select>
        </div>
      </div>

      {/* 1. Delivery Company Selection */}
      <div className="form-group" style={{ marginBottom: gapMb }}>
        <label className="form-label" style={{ fontWeight: 800, color: 'var(--burgundy)', fontSize: compact ? '0.86rem' : undefined, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>🚚 شركة التوصيل (Société de Livraison) *</span>
          {!deliveryCompany && <span style={{ fontSize: '0.76rem', color: '#E11D48', fontWeight: 800 }}>يرجى الاختيار 👇</span>}
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '6px' }}>
          {[
            { id: 'yalidine', label: '📦 Yalidine Express', rate: yalidineRate },
            { id: 'zrexpress', label: '⚡ ZR Express', rate: zrRate }
          ].map(opt => {
            const isSelected = deliveryCompany === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onUserInteract?.();
                  setDeliveryCompany(opt.id);
                  setSelectedOffice('');
                }}
                style={{
                  padding: compact ? '10px 8px' : '14px 10px',
                  borderRadius: compact ? '12px' : '14px',
                  border: isSelected ? '2.5px solid var(--burgundy)' : '1.5px solid #E2E8F0',
                  background: isSelected ? '#FFF5F7' : '#FFFFFF',
                  color: isSelected ? 'var(--burgundy)' : '#475569',
                  boxShadow: isSelected ? '0 4px 14px rgba(128, 0, 32, 0.15)' : 'none',
                  fontWeight: 800,
                  fontSize: compact ? '0.86rem' : '0.94rem',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '3px',
                  transition: 'all 0.2s ease',
                  position: 'relative'
                }}
              >
                <span style={{ fontWeight: 900 }}>{opt.label}</span>
                <span style={{ fontSize: compact ? '0.84rem' : '0.92rem', color: '#059669', fontWeight: 900, direction: 'ltr' }}>
                  {subtotal >= 10000 ? 'مجاني (0 DA)' : (opt.rate > 0 ? `${formatPrice(opt.rate)} DA` : 'حسب الولاية')}
                </span>
                {isSelected && (
                  <span style={{ position: 'absolute', top: 5, right: 7, fontSize: '0.82rem' }}>✅</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Delivery Mode Selection */}
      <div className="form-group" style={{ marginBottom: gapMb }}>
        <label className="form-label" style={{ fontWeight: 800, color: 'var(--burgundy)', fontSize: compact ? '0.86rem' : undefined, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>📍 نوع التوصيل (Mode de Livraison) *</span>
          {!deliveryMode && <span style={{ fontSize: '0.76rem', color: '#E11D48', fontWeight: 800 }}>يرجى الاختيار 👇</span>}
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '6px' }}>
          <button
            type="button"
            onClick={() => {
              onUserInteract?.();
              setDeliveryMode('Livraison Domicile (توصيل للمنزل)');
            }}
            style={{
              padding: compact ? '10px 8px' : '14px 10px',
              borderRadius: compact ? '12px' : '14px',
              border: deliveryMode.includes('Domicile') ? '2.5px solid var(--burgundy)' : '1.5px solid #E2E8F0',
              background: deliveryMode.includes('Domicile') ? '#FFF5F7' : '#FFFFFF',
              color: deliveryMode.includes('Domicile') ? 'var(--burgundy)' : '#475569',
              boxShadow: deliveryMode.includes('Domicile') ? '0 4px 14px rgba(128, 0, 32, 0.15)' : 'none',
              fontWeight: 800,
              fontSize: compact ? '0.86rem' : '0.94rem',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '3px',
              transition: 'all 0.2s ease',
              position: 'relative'
            }}
          >
            <span style={{ fontSize: compact ? '1.25rem' : '1.5rem' }}>🏠</span>
            <span>لباب المنزل</span>
            <span style={{ fontSize: '0.72rem', color: deliveryMode.includes('Domicile') ? 'var(--burgundy)' : '#64748B', fontWeight: 700 }}>Livraison Domicile</span>
            {deliveryMode.includes('Domicile') && (
              <span style={{ position: 'absolute', top: 5, right: 7, fontSize: '0.82rem' }}>✅</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onUserInteract?.();
              setDeliveryMode('Livraison Bureau (توصيل للمكتب)');
            }}
            style={{
              padding: compact ? '10px 8px' : '14px 10px',
              borderRadius: compact ? '12px' : '14px',
              border: isBureauDelivery ? '2.5px solid var(--burgundy)' : '1.5px solid #E2E8F0',
              background: isBureauDelivery ? '#FFF5F7' : '#FFFFFF',
              color: isBureauDelivery ? 'var(--burgundy)' : '#475569',
              boxShadow: isBureauDelivery ? '0 4px 14px rgba(128, 0, 32, 0.15)' : 'none',
              fontWeight: 800,
              fontSize: compact ? '0.86rem' : '0.94rem',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '3px',
              transition: 'all 0.2s ease',
              position: 'relative'
            }}
          >
            <span style={{ fontSize: compact ? '1.25rem' : '1.5rem' }}>🏢</span>
            <span>من المكتب / الفرع</span>
            <span style={{ fontSize: '0.72rem', color: isBureauDelivery ? 'var(--burgundy)' : '#64748B', fontWeight: 700 }}>Stop Desk</span>
            {isBureauDelivery && (
              <span style={{ position: 'absolute', top: 5, right: 7, fontSize: '0.82rem' }}>✅</span>
            )}
          </button>
        </div>
      </div>

      {/* 3. Stop Desk Agency Selection */}
      {isBureauDelivery && (
        <div className="form-group animate-fade-up" style={{ marginBottom: gapMb, background: '#EFF6FF', border: '1.5px solid #93C5FD', padding: compact ? '12px' : '14px', borderRadius: compact ? '12px' : '14px' }}>
          <label className="form-label" style={{ fontWeight: 800, color: '#1E40AF', fontSize: compact ? '0.84rem' : undefined, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              🏢 تحديد مكتب / فرع {deliveryCompany === 'zrexpress' ? 'ZR Express' : 'Yalidine'} *
            </span>
            {!selectedOffice && <span style={{ fontSize: '0.75rem', color: '#E11D48', fontWeight: 800 }}>يرجى التحديد 👇</span>}
          </label>
          <select
            className="form-select"
            style={{
              padding: inputPad,
              fontSize: compact ? '0.88rem' : '0.95rem',
              borderColor: !selectedOffice ? '#F43F5E' : '#60A5FA',
              background: !selectedOffice ? '#FFF1F2' : '#FFFFFF',
              fontWeight: 800,
              marginTop: '6px',
              color: '#1E293B',
              width: '100%',
              boxSizing: 'border-box',
              boxShadow: !selectedOffice ? '0 0 0 2px rgba(244, 63, 94, 0.15)' : 'none'
            }}
            value={selectedOffice}
            onChange={(e) => setSelectedOffice(e.target.value)}
            required={isBureauDelivery}
          >
            <option value="">-- اختر مكتب / فرع الاستلام * --</option>
            {availableOfficesForWilaya.map((officeOption, idx) => (
              <option key={idx} value={officeOption}>
                {officeOption}
              </option>
            ))}
          </select>
          <span style={{ fontSize: '0.76rem', color: !selectedOffice ? '#E11D48' : '#2563EB', marginTop: '5px', display: 'block', fontWeight: 700 }}>
            {!selectedOffice
              ? '⚠️ إجباري: يجب اختيار المكتب أو الفرع الذي ترغب في استلام الطرد منه.'
              : 'ℹ️ سيصلك الطرد إلى هذا المكتب ويمكنك استلامه والدفع مباشرة عند وصوله.'}
          </span>
        </div>
      )}

      {/* Live Order & Delivery Calculation Summary */}
      <div style={{
        marginTop: compact ? '12px' : '24px',
        background: 'linear-gradient(135deg, #FFF9FA 0%, #FFF5F7 100%)',
        border: compact ? '1.5px solid #FBCFE8' : '2px solid #FBCFE8',
        borderRadius: compact ? '14px' : '16px',
        padding: compact ? '14px' : '20px',
        boxShadow: '0 4px 15px rgba(128, 0, 32, 0.05)'
      }}>
        <h4 style={{ fontSize: compact ? '0.9rem' : '1rem', fontWeight: 900, color: 'var(--burgundy)', margin: compact ? '0 0 10px 0' : '0 0 14px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
          💳 تفاصيل الحساب ومبلغ الطلبية مع التوصيل
        </h4>

        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: compact ? '0.88rem' : '0.95rem', color: '#475569' }}>
          <span>{itemsSummaryLabel}:</span>
          <strong style={{ color: '#1E293B', direction: 'ltr' }}>{formatPrice(subtotal)} DA</strong>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px', fontSize: compact ? '0.88rem' : '0.95rem', color: '#475569' }}>
          <span>سعر التوصيل ({wilaya.split('-')[1]?.trim() || wilaya}):</span>
          {subtotal >= 10000 ? (
            <strong style={{ color: '#059669', fontSize: compact ? '0.92rem' : '1.05rem' }}>
              مجاني 🎉
            </strong>
          ) : (!deliveryMode || !deliveryCompany) ? (
            <span style={{ color: '#E11D48', fontSize: compact ? '0.8rem' : '0.85rem', fontWeight: 800 }}>يرجى اختيار نوع وشركة التوصيل</span>
          ) : (
            <strong style={{ color: '#059669', fontSize: compact ? '0.95rem' : '1.05rem', direction: 'ltr' }}>
              {deliveryFee > 0 ? `+${formatPrice(deliveryFee)} DA` : 'مجاني'}
            </strong>
          )}
        </div>

        <div style={{ borderTop: '2px dashed #F472B6', paddingTop: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <span style={{ fontSize: compact ? '0.92rem' : '1rem', fontWeight: 900, color: '#1E293B', display: 'block' }}>المبلغ الإجمالي عند الاستلام:</span>
            <span style={{ fontSize: '0.76rem', color: '#64748B' }}>
              {deliveryMode ? (isBureauDelivery ? 'استلام من المكتب' : 'توصيل لباب المنزل') : 'الدفع نقداً عند الاستلام'}
            </span>
          </div>
          <span style={{ fontSize: compact ? '1.28rem' : '1.45rem', fontWeight: 900, color: 'var(--burgundy-dark)', direction: 'ltr' }}>
            {formatPrice(subtotal + deliveryFee)} DA
          </span>
        </div>
      </div>
    </div>
  );
}

function ProductDetailPage({ product, products, categoriesList, onBack, onAddToCart, onCategorySelect, isHotSale = false, expressOrderProps = null, onSubmitDirectOrder = null }) {
  const isHotSaleItem = Boolean(
    isHotSale ||
    product?.isHotSale ||
    product?.is_hot_sale ||
    product?.hot_sale ||
    (typeof product?.badge === 'string' && /hot\s*sale|top\s*vente|الأكثر\s*مبيع/i.test(product.badge)) ||
    product?.category === 'hot_sale' ||
    product?.category === 'hot'
  );

  const [isTryOnOpen, setIsTryOnOpen] = useState(false);
  const [tryOnImage, setTryOnImage] = useState(null);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  const handleTryOnFileSelected = async (file) => {
    if (!file) return;
    try {
      if (!(await isSupportedImageFile(file))) {
        showToast('⚠️ يرجى اختيار ملف صورة صالح', 'warning');
        return;
      }
      const { dataUrl: dataUri } = await prepareImageForUpload(file, {
        maxSize: 1200,
        preferredMime: 'image/jpeg',
        quality: 0.88,
        onHeicConverting: () => showToast('⏳ جاري تحويل صورة الآيفون تلقائياً...', 'info', 4000)
      });
      setTryOnImage(dataUri);
      setIsTryOnOpen(true);
    } catch (err) {
      console.error('Try-On storefront image load failed:', err);
      showToast('❌ تعذرت قراءة هذه الصورة، يرجى المحاولة بصورة أخرى', 'error');
    }
  };

  const [selectedVariantIdx, setSelectedVariantIdx] = useState(null);
  const [selectedSize, setSelectedSize] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [isSubmittingExpress, setIsSubmittingExpress] = useState(false);
  const [expressOrderSuccess, setExpressOrderSuccess] = useState(null);

  const [waitlistName, setWaitlistName] = useState('');
  const [waitlistWhatsapp, setWaitlistWhatsapp] = useState('');
  const [isWaitlistSubmitting, setIsWaitlistSubmitting] = useState(false);
  const [waitlistSuccess, setWaitlistSuccess] = useState(false);
  const [showWaitlistForm, setShowWaitlistForm] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
    window.scrollTo(0, 0);
    setSelectedVariantIdx(null);
    setSelectedSize(null);
    setQuantity(1);
    setActiveImageIdx(0);
    setShowWaitlistForm(false);
    setWaitlistSuccess(false);
    setExpressOrderSuccess(null);
  }, [product?.id]);

  const bulkPrice5 = useMemo(() => {
    if (!product?.description) return 0;
    try {
      const parts = product.description.split('|||');
      if (parts[1]) {
        const meta = JSON.parse(parts[1]);
        return Number(meta.bulkPrice5 || 0);
      }
    } catch (e) {}
    return 0;
  }, [product?.description]);

  const effectiveUnitPrice = (bulkPrice5 > 0 && quantity >= 5) ? bulkPrice5 : Number(product?.price || 0);
  const expressSubtotal = effectiveUnitPrice * quantity;
  const expressShipping = useMemo(() => {
    if (!expressOrderProps) {
      return { isBureau: false, isFreeShipping: false, yalidineRate: 0, zrRate: 0, deliveryFee: 0 };
    }
    return computeShippingFees({
      wilaya: expressOrderProps.wilaya,
      deliveryMode: expressOrderProps.deliveryMode,
      deliveryCompany: expressOrderProps.deliveryCompany,
      subtotal: expressSubtotal
    });
  }, [expressOrderProps?.wilaya, expressOrderProps?.deliveryMode, expressOrderProps?.deliveryCompany, expressSubtotal]);

  const onPdpContextChange = expressOrderProps?.onPdpContextChange;
  useEffect(() => {
    if (!onPdpContextChange || !product) return;
    const hasColorOptions = Array.isArray(product?.colorVariants) && product.colorVariants.length > 0;
    const curVariants = hasColorOptions ? product.colorVariants : [];
    const curVariant = selectedVariantIdx !== null ? curVariants[selectedVariantIdx] : null;
    const colorMissing = hasColorOptions && !curVariant;
    const sizeMissing = !selectedSize;
    const resolvedColor = curVariant
      ? curVariant.color
      : (hasColorOptions ? 'غير محدد' : 'Couleur Standard');
    const resolvedSize = selectedSize || 'غير محدد';
    const itemLabel = (resolvedColor && resolvedColor !== 'Standard' && resolvedColor !== 'Couleur Standard' && resolvedColor !== 'غير محدد')
      ? `${product.title} (${resolvedColor})`
      : product.title;

    onPdpContextChange({
      productId: product.id,
      productTitle: itemLabel,
      color: resolvedColor,
      size: resolvedSize,
      qty: quantity,
      unitPrice: effectiveUnitPrice,
      subtotal: expressSubtotal,
      sku: product.sku || product.barcode || '',
      barcode: product.barcode || product.sku || '',
      incompleteVariant: colorMissing || sizeMissing,
      isCompleted: Boolean(expressOrderSuccess)
    });
  }, [
    onPdpContextChange,
    product?.id,
    product?.title,
    product?.sku,
    product?.barcode,
    product?.colorVariants,
    selectedVariantIdx,
    selectedSize,
    quantity,
    effectiveUnitPrice,
    expressSubtotal,
    expressOrderSuccess
  ]);

  useEffect(() => {
    return () => {
      onPdpContextChange?.(null);
    };
  }, [onPdpContextChange]);

  const linkedProducts = useMemo(() => {
    if (!product || !product.description || !Array.isArray(products)) return [];
    try {
      const parts = product.description.split('|||');
      if (parts[1]) {
        const meta = JSON.parse(parts[1]);
        const ids = meta.linkedProductIds || [];
        return products.filter(p => ids.includes(p.id) && getProductTotalStock(p) > 0);
      }
    } catch(e) {}
    return [];
  }, [product, products]);

  const colorVariants = Array.isArray(product?.colorVariants) ? product.colorVariants : [];
  const activeVariant = selectedVariantIdx !== null ? colorVariants[selectedVariantIdx] : null;

  // Sizes available for the active variant or product (showing all sizes including 0 stock)
  let rawSizes = [];
  if (activeVariant?.stock && typeof activeVariant.stock === 'object') {
    rawSizes = Object.keys(activeVariant.stock);
  } else if (Array.isArray(product?.colorVariants) && product.colorVariants.length > 0) {
    const allVariantSizes = new Set();
    product.colorVariants.forEach(cv => {
      if (cv.stock && typeof cv.stock === 'object') {
        Object.keys(cv.stock).forEach(sz => allVariantSizes.add(sz));
      }
    });
    rawSizes = Array.from(allVariantSizes);
  }
  
  if (rawSizes.length === 0) {
    if (Array.isArray(product?.sizes)) {
      rawSizes = product.sizes;
    } else if (typeof product?.sizes === 'string') {
      rawSizes = product.sizes.split(/[,/-]/).map(s => s.trim()).filter(Boolean);
    } else {
      rawSizes = ["Standard"];
    }
  }

  const availableSizes = (Array.isArray(rawSizes) && rawSizes.length > 0 ? rawSizes : ["Standard"]).sort((a, b) => {
    const numA = Number(a);
    const numB = Number(b);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    return 0; // maintain original order for clothes (e.g. S, M, L)
  });

  // Clear selected size if it's no longer available in the newly selected color variant
  // Note: we no longer clear it if stock <= 0, so the user can select out-of-stock sizes to join waitlist
  useEffect(() => {
    if (selectedSize) {
      if (!availableSizes.includes(selectedSize)) {
        setSelectedSize(null);
      }
    }
    setWaitlistSuccess(false); // Reset waitlist success message when changing variant
    setShowWaitlistForm(false); // Reset waitlist form
  }, [selectedVariantIdx]);

  useEffect(() => {
    setWaitlistSuccess(false); // Reset waitlist success message when changing size
    setShowWaitlistForm(false); // Reset waitlist form
  }, [selectedSize]);

  // Sync main image when variant changes
  useEffect(() => {
    const imgList = Array.isArray(product?.images) && product.images.length > 0 ? product.images : [product?.image || ''];
    if (activeVariant?.image) {
      const matchedIdx = imgList.indexOf(activeVariant.image);
      if (matchedIdx !== -1) {
        setActiveImageIdx(matchedIdx);
        return;
      }
    }
    if (selectedVariantIdx !== null && selectedVariantIdx < imgList.length) {
      setActiveImageIdx(selectedVariantIdx);
    }
  }, [selectedVariantIdx, activeVariant]);

  const allImages = Array.isArray(product?.images) && product.images.length > 0 
    ? product.images 
    : [product?.image || ''];

  const validateVariantAndStock = () => {
    if (colorVariants.length > 0 && selectedVariantIdx === null) {
      showToast("يرجى اختيار اللون أولاً / Veuillez choisir une couleur", "error");
      document.getElementById('pdp-color-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return { ok: false };
    }
    if (selectedSize === null) {
      showToast("يرجى اختيار المقاس أولاً / Veuillez choisir une taille", "error");
      document.getElementById('pdp-size-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return { ok: false };
    }

    // Check stock zero & max limit logic
    let currentSizeStock = null;
    if (activeVariant?.stock && typeof activeVariant.stock === 'object') {
      currentSizeStock = activeVariant.stock[selectedSize] !== undefined ? Number(activeVariant.stock[selectedSize]) : 0;
    } else if (product?.stock !== undefined) {
      currentSizeStock = Number(product.stock);
    }

    const isZeroStock = currentSizeStock !== null && currentSizeStock <= 0;
    if (isZeroStock) {
      setShowWaitlistForm(true);
      return { ok: false };
    }

    if (currentSizeStock !== null && currentSizeStock > 0 && quantity > currentSizeStock) {
      showToast(`عذراً، الكمية المتوفرة حالياً في المخزون لهذا المقاس هي ${currentSizeStock} قطعة فقط!`, "error");
      return { ok: false };
    }

    return { ok: true };
  };

  const handleAdd = () => {
    const check = validateVariantAndStock();
    if (!check.ok) return;

    onAddToCart(product, selectedVariantIdx !== null ? selectedVariantIdx : 0, {
      color: activeVariant ? activeVariant.color : 'Couleur Standard',
      colorHex: activeVariant ? activeVariant.colorHex : '#CBD5E1',
      size: selectedSize,
      image: activeVariant?.image || allImages[activeImageIdx] || product.image,
      qty: quantity
    });
  };

  const handleExpressSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingExpress) return;

    const check = validateVariantAndStock();
    if (!check.ok) return;
    if (!onSubmitDirectOrder) return;

    setIsSubmittingExpress(true);
    try {
      const selectedColor = activeVariant ? activeVariant.color : 'Couleur Standard';
      const itemLabel = (selectedColor && selectedColor !== 'Standard' && selectedColor !== 'Couleur Standard')
        ? `${product.title} (${selectedColor})`
        : product.title;

      const orderItems = [{
        productId: product.id,
        product: itemLabel,
        color: selectedColor,
        size: selectedSize,
        qty: quantity,
        price: effectiveUnitPrice,
        sku: product.sku || product.barcode || '',
        barcode: product.barcode || product.sku || ''
      }];

      const res = await onSubmitDirectOrder({
        orderItems,
        subtotal: expressSubtotal,
        deliveryFee: expressShipping.deliveryFee
      });

      if (res) {
        setExpressOrderSuccess(res);
        setQuantity(1);
        showToast("✅ تم تسجيل طلبيتك بنجاح! سنتصل بك لتأكيد الإرسال.", "success");
      }
    } finally {
      setIsSubmittingExpress(false);
    }
  };

  return (
    <div className="mazyoud-pdp-container">
      <Helmet>
        <title>{product?.title ? `${product.title} - Pyjama DZ` : 'تفاصيل المنتج - Pyjama DZ'}</title>
        <meta name="description" content={product?.description ? (product.description.split('|||')[0]).substring(0, 160) : 'أفضل متجر بيجامات في الجزائر'} />
        <meta property="og:title" content={product?.title || 'Pyjama DZ'} />
        <meta property="og:image" content={allImages[0] || '/luxury_pyjama_store_hero_1783543440843.png'} />
      </Helmet>

      {/* Back Button */}
      <button type="button" className="mazyoud-pdp-back-btn" onClick={onBack}>
        <ArrowRight size={18} style={{ transform: 'rotate(180deg)', marginLeft: '8px' }} />
        <span>العودة للمتجر / Retour à la boutique</span>
      </button>

      <div className="mazyoud-pdp-grid">
        {/* Left Column: Image Gallery */}
        <div className="mazyoud-pdp-gallery">
          <div className="mazyoud-pdp-main-image-container">
            <img 
              src={allImages[activeImageIdx] || product.image || ''} 
              alt={product.title} 
              className="mazyoud-pdp-main-image" 
            />
            {isHotSaleItem ? (
              <div className="badge-hot-sale-animated" style={{ position: 'absolute', top: 16, left: 16, zIndex: 10 }}>
                <span className="hot-sale-flame">🔥</span>
                <span>HOT SALE</span>
              </div>
            ) : Boolean(product.oldPrice && Number(product.oldPrice) > Number(product.price)) ? (
              <span className="mazyoud-pdp-promo-badge">Promo</span>
            ) : null}
          </div>
          {allImages.length > 1 && (
            <div className="mazyoud-pdp-thumbnails">
              {allImages.map((img, idx) => (
                <div 
                  key={idx} 
                  className={`mazyoud-pdp-thumbnail-wrapper ${idx === activeImageIdx ? 'active' : ''}`}
                  onClick={() => setActiveImageIdx(idx)}
                >
                  <img loading="lazy" decoding="async" src={img} alt={`${product.title} thumbnail ${idx}`} />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Product Info & Actions */}
        <div className="mazyoud-pdp-details">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px', marginBottom: '14px' }}>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', flexWrap: 'wrap', gap: '8px' }}>
                <span 
                  className="mazyoud-pdp-category"
                  onClick={() => {
                    if (onCategorySelect) {
                      const matchedId = getProductCategoryGroupId(product?.category, categoriesList);
                      onCategorySelect(matchedId);
                    }
                  }}
                  style={{ 
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    textDecoration: 'none',
                    margin: 0
                  }}
                  onMouseOver={(e) => e.currentTarget.style.color = 'var(--burgundy)'}
                  onMouseOut={(e) => e.currentTarget.style.color = '#888'}
                >
                  {getProductDisplayCategory(product?.category, categoriesList)}
                </span>

                {/* Golden Stars Rating Pill */}
                <div 
                  className="mazyoud-pdp-rating" 
                  style={{ 
                    margin: 0, 
                    cursor: 'pointer', 
                    display: 'inline-flex', 
                    alignItems: 'center', 
                    gap: '6px', 
                    background: '#FFFBEB', 
                    padding: '4px 10px', 
                    borderRadius: '20px', 
                    border: '1px solid #FDE68A' 
                  }}
                  onClick={() => {
                    const el = document.querySelector('.product-reviews-container');
                    if (el) el.scrollIntoView({ behavior: 'smooth' });
                  }}
                  title="اضغط للانتقال إلى تقييمات وآراء الزبائن"
                >
                  <div className="stars" style={{ display: 'flex', gap: '2px' }}>
                    <Star size={14} fill="#F59E0B" color="#F59E0B" />
                    <Star size={14} fill="#F59E0B" color="#F59E0B" />
                    <Star size={14} fill="#F59E0B" color="#F59E0B" />
                    <Star size={14} fill="#F59E0B" color="#F59E0B" />
                    <Star size={14} fill="#F59E0B" color="#F59E0B" />
                  </div>
                  <span className="rating-text" style={{ fontSize: '0.8rem', color: '#B45309', fontWeight: 800 }}>
                    4.9 / 5 (تقييمات الزبائن ⭐)
                  </span>
                </div>
              </div>

              <h1 className="mazyoud-pdp-title" style={{ margin: 0, fontSize: '1.65rem', fontWeight: 900, color: '#1E293B', lineHeight: '1.3' }}>{product.title}</h1>
            </div>

            {/* Quick Linked Product Thumbnail */}
            {linkedProducts.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center' }}>
                {linkedProducts.slice(0, 2).map(lp => {
                  const firstImg = lp.images?.[0] || lp.image || '';
                  return (
                    <div 
                      key={lp.id}
                      onClick={() => {
                        const cv = lp.colorVariants?.[0];
                        const defaultColor = cv?.color || 'Standard';
                        let defaultSize = 'Standard';
                        if (cv?.stock && typeof cv.stock === 'object') {
                          const sizes = Object.keys(cv.stock).filter(sz => cv.stock[sz] > 0);
                          if (sizes.length > 0) defaultSize = sizes[0];
                        } else if (Array.isArray(lp.sizes) && lp.sizes.length > 0) {
                          defaultSize = lp.sizes[0];
                        }
                        
                        onAddToCart(lp, 0, {
                          color: defaultColor,
                          colorHex: cv?.colorHex || '#CBD5E1',
                          size: defaultSize,
                          image: cv?.image || lp.image,
                          qty: 1
                        });
                        showToast("🛒 تمت إضافة المنتج المكمل للسلة! يمكنك تعديل مقاسه ولونه داخل السلة.", 'success');
                      }}
                      style={{ 
                        width: '120px', 
                        height: '120px', 
                        borderRadius: '12px', 
                        border: '3px solid var(--burgundy)', 
                        background: 'white',
                        position: 'relative',
                        cursor: 'pointer',
                        boxShadow: '0 4px 15px rgba(0,0,0,0.1)',
                        transition: 'transform 0.2s',
                        overflow: 'hidden'
                      }}
                      onMouseOver={(e) => e.currentTarget.style.transform = 'scale(1.05)'}
                      onMouseOut={(e) => e.currentTarget.style.transform = 'scale(1)'}
                      title={`اضغط لإضافة ${lp.title} إلى السلة`}
                    >
                      <img loading="lazy" decoding="async" src={firstImg} alt={lp.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mazyoud-pdp-price-box" style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '12px 18px',
            background: 'linear-gradient(135deg, #FFF5F7 0%, #FFFFFF 100%)',
            borderRadius: '16px',
            border: '1.5px solid #FCE7F3',
            margin: '12px 0 16px',
            boxShadow: '0 2px 10px rgba(216, 108, 134, 0.08)',
            boxSizing: 'border-box',
            width: '100%'
          }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
              <span className="current-price" style={{ direction: 'ltr', display: 'inline-block', fontSize: '1.9rem', fontWeight: 950, color: '#C8102E' }}>
                {formatPrice(product.price)} DA
              </span>
              {Boolean(product.oldPrice && Number(product.oldPrice) > Number(product.price)) && (
                <span className="old-price" style={{ direction: 'ltr', display: 'inline-block', fontSize: '1.15rem', color: '#94A3B8', textDecoration: 'line-through' }}>
                  {formatPrice(product.oldPrice)} DA
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: '#ECFDF5', color: '#059669', padding: '6px 12px', borderRadius: '20px', fontSize: '0.82rem', fontWeight: 800, border: '1px solid #A7F3D0' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#10B981', display: 'inline-block' }}></span>
              <span>متوفر للطلب ⚡</span>
            </div>
          </div>

          {bulkPrice5 > 0 && (
            <div style={{ background: '#FDF2F8', color: '#DB2777', padding: '10px 16px', borderRadius: '12px', fontSize: '0.9rem', fontWeight: 850, border: '1px solid #FBCFE8', display: 'inline-flex', alignItems: 'center', gap: '8px', marginTop: '4px', marginBottom: '12px', width: '100%', justifyContent: 'space-between' }}>
              <span>🎁 عرض خاص:</span>
              <span><strong style={{ direction: 'ltr', display: 'inline-block' }}>{formatPrice(bulkPrice5)} DA</strong> للقطعة عند شراء 5 حبات فما فوق!</span>
            </div>
          )}

          {(() => {
            const mainDesc = (product.description || '').split('|||')[0];
            if (!mainDesc || !mainDesc.trim()) return null;
            return (
              <p 
                className="mazyoud-pdp-desc" 
                style={{ 
                  marginBottom: '16px', 
                  whiteSpace: 'pre-line',
                  wordBreak: 'break-word',
                  lineHeight: '1.65'
                }}
              >
                {mainDesc}
              </p>
            );
          })()}

          <hr className="mazyoud-pdp-divider" style={{ margin: '0 0 18px' }} />

          {/* Color Selection */}
          {colorVariants.length > 0 && (
            <div id="pdp-color-section" className="mazyoud-pdp-option-section" style={{ marginBottom: '18px' }}>
              <div className="option-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontWeight: 800, fontSize: '0.92rem', color: '#334155' }}>🎨 الألوان (Couleurs) :</span>
                <span style={{ background: '#F1F5F9', color: 'var(--burgundy, #6B1D2F)', padding: '3px 10px', borderRadius: '12px', fontSize: '0.82rem', fontWeight: 800, border: '1px solid #E2E8F0' }}>
                  {activeVariant?.color || 'يرجى الاختيار / Veuillez choisir'}
                </span>
              </div>
              <div className="color-swatches-grid" style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                {colorVariants.map((cv, idx) => {
                  const isSelected = selectedVariantIdx === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`color-swatch-circle ${isSelected ? 'active' : ''}`}
                      style={{ 
                        backgroundColor: cv.colorHex || '#CBD5E1', 
                        width: '38px', 
                        height: '38px',
                        border: isSelected ? '3px solid var(--burgundy, #6B1D2F)' : '2px solid #E2E8F0',
                        boxShadow: isSelected ? '0 0 0 3px rgba(128,0,32,0.2)' : 'none',
                        cursor: 'pointer'
                      }}
                      onClick={() => setSelectedVariantIdx(idx)}
                      title={cv.color}
                    >
                      {isSelected && <Check size={16} color={cv.colorHex && (cv.colorHex.toLowerCase() === '#ffffff' || cv.colorHex.toLowerCase() === '#fff') ? '#000' : '#FFF'} />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Size Selection */}
          <div id="pdp-size-section" className="mazyoud-pdp-option-section" style={{ marginBottom: '18px' }}>
            <div className="option-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <span style={{ fontWeight: 800, fontSize: '0.92rem', color: '#334155' }}>📏 المقاسات (Tailles) :</span>
              <span style={{ background: selectedSize ? 'var(--burgundy, #6B1D2F)' : '#F1F5F9', color: selectedSize ? '#FFF' : '#64748B', padding: '3px 10px', borderRadius: '12px', fontSize: '0.82rem', fontWeight: 800, border: '1px solid #E2E8F0' }}>
                {selectedSize || 'يرجى الاختيار / Veuillez choisir'}
              </span>
            </div>
            <div className="size-swatches-grid" style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              {availableSizes.map((size) => {
                const isSelected = selectedSize === size;
                let sizeStock = null;
                if (activeVariant?.stock && typeof activeVariant.stock === 'object') {
                  sizeStock = activeVariant.stock[size] !== undefined ? Number(activeVariant.stock[size]) : 0;
                }
                const isZeroStock = sizeStock !== null && sizeStock <= 0;

                return (
                  <button
                    key={size}
                    type="button"
                    className={`size-swatch-pill ${isSelected ? 'active' : ''}`}
                    onClick={() => setSelectedSize(size)}
                    style={{
                      minWidth: '64px',
                      height: '44px',
                      padding: '0 18px',
                      borderRadius: '12px',
                      border: isSelected ? '2px solid var(--burgundy, #6B1D2F)' : '1.5px solid #CBD5E1',
                      background: isSelected ? 'var(--burgundy, #6B1D2F)' : '#FFFFFF',
                      color: isSelected ? '#FFFFFF' : '#1E293B',
                      fontWeight: 800,
                      fontSize: '0.95rem',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'all 0.2s',
                      boxShadow: isSelected ? '0 4px 12px rgba(107, 29, 47, 0.2)' : 'none'
                    }}
                  >
                    {size}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quantity Selector */}
          {(() => {
            let maxAvailableStock = 999;
            if (activeVariant?.stock && typeof activeVariant.stock === 'object' && selectedSize) {
              const sStock = activeVariant.stock[selectedSize];
              if (sStock !== undefined && !isNaN(Number(sStock))) {
                maxAvailableStock = Math.max(0, Number(sStock));
              }
            } else if (product?.stock !== undefined && !isNaN(Number(product.stock))) {
              maxAvailableStock = Math.max(0, Number(product.stock));
            }

            return (
              <div className="mazyoud-pdp-qty-row" style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                margin: '14px 0 20px',
                padding: '12px 16px',
                background: '#F8FAFC',
                borderRadius: '14px',
                border: '1px solid #E2E8F0',
                boxSizing: 'border-box',
                width: '100%'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '0.92rem', color: '#1E293B' }}>
                  <span>🔢 الكمية (Quantité) :</span>
                </div>
                <div className="mazyoud-pdp-qty-selector" style={{ direction: 'ltr', display: 'flex', alignItems: 'center', background: '#FFF', borderRadius: '10px', border: '1.5px solid #CBD5E1', overflow: 'hidden' }}>
                  <button 
                    type="button" 
                    onClick={() => setQuantity(Math.max(1, quantity - 1))}
                    className="qty-btn"
                    style={{ padding: '8px 14px', border: 'none', background: '#F1F5F9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Minus size={16} />
                  </button>
                  <span className="qty-value" style={{ padding: '0 16px', fontWeight: 900, fontSize: '1.05rem', minWidth: '40px', textAlign: 'center' }}>
                    {quantity}
                  </span>
                  <button 
                    type="button" 
                    onClick={() => {
                      if (quantity < maxAvailableStock) {
                        setQuantity(quantity + 1);
                      } else {
                        showToast(`عذراً، الكمية المتوفرة في المخزون لهذا المقاس هي ${maxAvailableStock} قطعة فقط!`, "warning");
                      }
                    }}
                    className="qty-btn"
                    style={{ 
                      padding: '8px 14px', 
                      border: 'none', 
                      background: '#F1F5F9', 
                      cursor: quantity >= maxAvailableStock ? 'not-allowed' : 'pointer',
                      opacity: quantity >= maxAvailableStock ? 0.4 : 1,
                      display: 'flex', 
                      alignItems: 'center', 
                      justifyContent: 'center'
                    }}
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Waitlist Logic */}
          {(() => {
            if (showWaitlistForm) {
              return (
                <div style={{ marginTop: '20px', background: '#FFF1F2', border: '1px solid #FECDD3', borderRadius: '16px', padding: '20px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#E11D48', marginBottom: '15px', fontWeight: 'bold' }}>
                    <span style={{ fontSize: '1.2rem' }}>⚠️</span>
                    <span>عذراً، هذا المقاس غير متوفر حالياً!</span>
                  </div>
                  
                  {waitlistSuccess ? (
                    <div style={{ background: '#ECFCCB', color: '#4D7C0F', padding: '15px', borderRadius: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <CheckCircle2 size={20} />
                      تم تسجيل طلبك بنجاح! سنخبرك عبر الواتساب فور توفره.
                    </div>
                  ) : (
                    <form onSubmit={async (e) => {
                      e.preventDefault();
                      if(!waitlistName || !waitlistWhatsapp) return;
                      if(!isValidAlgerianPhone(waitlistWhatsapp)) {
                        showToast("⚠️ يرجى إدخال رقم واتساب جزائري صحيح يبدأ بـ 05 أو 06 أو 07 يتكون من 10 أرقام", "error");
                        return;
                      }
                      setIsWaitlistSubmitting(true);
                      
                      const { error } = await supabase.from('waitlist').insert([{
                        client_name: waitlistName,
                        whatsapp_number: waitlistWhatsapp,
                        product_id: product.id,
                        product_title: product.title,
                        color: activeVariant ? activeVariant.color : 'Standard',
                        size: selectedSize,
                        status: 'pending'
                      }]);
                      
                      setIsWaitlistSubmitting(false);
                      if(!error) {
                        setWaitlistSuccess(true);

                        // 🔔 Send immediate WhatsApp confirmation message to customer
                        fetch('/api/send-order-whatsapp', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            phone: waitlistWhatsapp,
                            clientName: waitlistName,
                            isWaitlist: true,
                            product: `${product.title} (${activeVariant ? activeVariant.color + ' - ' : ''}${selectedSize})`
                          })
                        }).catch(e => console.error('Waitlist WhatsApp send error:', e));

                        setWaitlistName('');
                        setWaitlistWhatsapp('');
                      } else {
                        showToast("حدث خطأ أثناء تسجيل الطلب", "error");
                      }
                    }}>
                      <p style={{ margin: '0 0 15px', fontSize: '0.9rem', color: '#4B5563' }}>سجل معلوماتك لنعلمك عبر الواتساب فور توفر هذه القطعة:</p>
                      <input 
                        type="text" 
                        placeholder="الاسم واللقب" 
                        required 
                        value={waitlistName}
                        onChange={(e) => setWaitlistName(e.target.value)}
                        style={{ width: '100%', padding: '12px', border: '1px solid #FECDD3', borderRadius: '10px', marginBottom: '10px', outline: 'none' }}
                      />
                      <input 
                        type="tel" 
                        placeholder="رقم الواتساب (مثال: 0771335039)" 
                        required 
                        value={waitlistWhatsapp}
                        onChange={(e) => setWaitlistWhatsapp(sanitizeAlgerianPhone(e.target.value))}
                        maxLength={10}
                        style={{ width: '100%', padding: '12px', border: '1px solid #FECDD3', borderRadius: '10px', marginBottom: '15px', outline: 'none', direction: 'ltr', textAlign: 'left' }}
                      />
                      <button 
                        type="submit" 
                        disabled={isWaitlistSubmitting}
                        style={{ width: '100%', background: '#E11D48', color: 'white', border: 'none', padding: '14px', borderRadius: '10px', fontWeight: 'bold', cursor: isWaitlistSubmitting ? 'wait' : 'pointer', transition: 'all 0.2s' }}
                      >
                        {isWaitlistSubmitting ? 'جاري التسجيل...' : 'أعلمني عند التوفر 🔔'}
                      </button>
                    </form>
                  )}
                </div>
              );
            }

            const needsColor = colorVariants.length > 0 && selectedVariantIdx === null;
            const needsSize = selectedSize === null;

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {/* OPTION 1: Express Direct Order Form BEFORE Add to Cart */}
                {expressOrderProps && (
                  expressOrderSuccess ? (
                    <div
                      className="animate-fade-up"
                      style={{
                        background: 'linear-gradient(135deg, #F0FDF4 0%, #DCFCE7 100%)',
                        border: '2px solid #86EFAC',
                        borderRadius: '18px',
                        padding: '22px 18px',
                        textAlign: 'center',
                        boxShadow: '0 8px 24px rgba(22, 163, 74, 0.12)'
                      }}
                    >
                      <CheckCircle2 size={50} color="#16A34A" style={{ margin: '0 auto 10px' }} />
                      <h3 style={{ fontSize: '1.28rem', fontWeight: 900, color: '#14532D', margin: '0 0 8px' }}>
                        Merci beaucoup ! يعطيك الصحة 🎉
                      </h3>
                      <p style={{ fontSize: '0.94rem', color: '#166534', margin: '0 0 14px', lineHeight: 1.6, fontWeight: 600 }}>
                        تم تسجيل طلبيتك بنجاح! سيتصل بك فريقنا عبر الهاتف خلال دقائق لتأكيد الإرسال.
                      </p>
                      <div style={{
                        background: '#FFFFFF',
                        border: '1px solid #BBF7D0',
                        borderRadius: '12px',
                        padding: '10px 14px',
                        fontSize: '0.86rem',
                        color: '#1E293B',
                        fontWeight: 700,
                        marginBottom: '14px',
                        textAlign: 'right'
                      }}>
                        <div>📦 <strong>الطلبية:</strong> {expressOrderSuccess.product}</div>
                        <div>📍 <strong>التوصيل:</strong> {expressOrderSuccess.wilaya} — {expressOrderSuccess.deliveryMode}</div>
                        <div style={{ color: '#059669', marginTop: '4px', fontSize: '0.92rem' }}>
                          💰 <strong>المبلغ عند الاستلام:</strong>{' '}
                          <span style={{ direction: 'ltr', display: 'inline-block' }}>
                            {formatPrice(expressOrderSuccess.totalPrice || expressOrderSuccess.price || 0)} DA
                          </span>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setExpressOrderSuccess(null);
                            expressOrderProps?.onUserInteract?.();
                          }}
                          style={{
                            flex: 1,
                            minWidth: '160px',
                            padding: '11px 14px',
                            borderRadius: '12px',
                            border: 'none',
                            background: '#16A34A',
                            color: '#FFFFFF',
                            fontWeight: 800,
                            fontSize: '0.9rem',
                            cursor: 'pointer'
                          }}
                        >
                          طلب قطعة أخرى
                        </button>
                        <button
                          type="button"
                          onClick={onBack}
                          style={{
                            flex: 1,
                            minWidth: '140px',
                            padding: '11px 14px',
                            borderRadius: '12px',
                            border: '1.5px solid #86EFAC',
                            background: '#FFFFFF',
                            color: '#166534',
                            fontWeight: 800,
                            fontSize: '0.9rem',
                            cursor: 'pointer'
                          }}
                        >
                          العودة للمتجر
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form
                      id="express-checkout-form"
                      onSubmit={handleExpressSubmit}
                      className="animate-fade-up"
                      style={{
                        background: '#FFFFFF',
                        border: '2px solid #FBCFE8',
                        borderRadius: '18px',
                        padding: '16px',
                        boxShadow: '0 8px 24px rgba(107, 29, 47, 0.08)',
                        boxSizing: 'border-box',
                        width: '100%'
                      }}
                    >
                      <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                        marginBottom: '12px',
                        paddingBottom: '10px',
                        borderBottom: '1.5px dashed #FCE7F3'
                      }}>
                        <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: 'var(--burgundy, #6B1D2F)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>⚡ اطلب الآن مباشرة</span>
                        </h3>
                        <span style={{ background: '#ECFDF5', color: '#059669', border: '1px solid #A7F3D0', padding: '3px 10px', borderRadius: '20px', fontSize: '0.76rem', fontWeight: 800 }}>
                          الدفع عند الاستلام 💰
                        </span>
                      </div>

                      {/* Selection Reminder Pill */}
                      <div style={{
                        marginBottom: '12px',
                        padding: '7px 12px',
                        borderRadius: '10px',
                        fontSize: '0.82rem',
                        fontWeight: 800,
                        background: (needsColor || needsSize) ? '#FFFBEB' : '#F8FAFC',
                        color: (needsColor || needsSize) ? '#B45309' : '#334155',
                        border: (needsColor || needsSize) ? '1px solid #FDE68A' : '1px solid #E2E8F0',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '6px'
                      }}>
                        {(needsColor || needsSize) ? (
                          <span>
                            👇 يرجى اختيار {needsColor && needsSize ? 'اللون والمقاس' : needsColor ? 'اللون' : 'المقاس'} أعلاه ثم ملء معلوماتك
                          </span>
                        ) : (
                          <span>
                            ✅ اختيارك: {activeVariant ? `${activeVariant.color} — ` : ''}المقاس <strong>{selectedSize}</strong> — الكمية <strong>{quantity}</strong>
                          </span>
                        )}
                      </div>

                      <DeliveryFormFields
                        compact={true}
                        onUserInteract={expressOrderProps.onUserInteract}
                        clientName={expressOrderProps.clientName}
                        setClientName={expressOrderProps.setClientName}
                        phone={expressOrderProps.phone}
                        setPhone={expressOrderProps.setPhone}
                        wilaya={expressOrderProps.wilaya}
                        setWilaya={expressOrderProps.setWilaya}
                        commune={expressOrderProps.commune}
                        setCommune={expressOrderProps.setCommune}
                        availableCommunes={expressOrderProps.availableCommunes}
                        deliveryCompany={expressOrderProps.deliveryCompany}
                        setDeliveryCompany={expressOrderProps.setDeliveryCompany}
                        deliveryMode={expressOrderProps.deliveryMode}
                        setDeliveryMode={expressOrderProps.setDeliveryMode}
                        selectedOffice={expressOrderProps.selectedOffice}
                        setSelectedOffice={expressOrderProps.setSelectedOffice}
                        availableOfficesForWilaya={expressOrderProps.availableOfficesForWilaya}
                        isBureauDelivery={expressShipping.isBureau}
                        yalidineRate={expressShipping.yalidineRate}
                        zrRate={expressShipping.zrRate}
                        deliveryFee={expressShipping.deliveryFee}
                        subtotal={expressSubtotal}
                        itemsSummaryLabel={`سعر القطعة (${quantity} ${quantity > 1 ? 'قطع' : 'قطعة'})`}
                      />

                      <button
                        type="submit"
                        disabled={isSubmittingExpress}
                        className="mazyoud-pdp-add-btn"
                        style={{
                          marginTop: '14px',
                          opacity: isSubmittingExpress ? 0.75 : 1,
                          cursor: isSubmittingExpress ? 'wait' : 'pointer'
                        }}
                      >
                        <CheckCircle2 size={20} style={{ marginLeft: '6px' }} />
                        <span>
                          {isSubmittingExpress
                            ? 'جاري تسجيل الطلبية...'
                            : 'تأكيد الطلب الآن / Commander Maintenant'}
                        </span>
                      </button>
                    </form>
                  )
                )}

                {/* Secondary divider + Add to Cart button BELOW Express Order Form */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: '4px 0 0' }}>
                  <div style={{ flex: 1, height: '1px', background: '#E2E8F0' }} />
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#64748B', whiteSpace: 'nowrap' }}>
                    أو للشراء مع منتجات أخرى
                  </span>
                  <div style={{ flex: 1, height: '1px', background: '#E2E8F0' }} />
                </div>

                <button
                  type="button"
                  onClick={handleAdd}
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    background: '#FFF5F7',
                    color: 'var(--burgundy, #6B1D2F)',
                    border: '1.5px solid #FBCFE8',
                    borderRadius: '14px',
                    fontSize: '0.94rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    transition: 'all 0.2s ease'
                  }}
                  onMouseOver={(e) => {
                    e.currentTarget.style.background = '#FCE7F3';
                    e.currentTarget.style.borderColor = 'var(--burgundy, #6B1D2F)';
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.background = '#FFF5F7';
                    e.currentTarget.style.borderColor = '#FBCFE8';
                  }}
                >
                  <ShoppingCart size={18} />
                  <span>إضافة إلى السلة / Ajouter au Panier</span>
                </button>
                {/* Hidden Native File Inputs for direct phone camera & gallery */}
                <input 
                  ref={cameraInputRef}
                  type="file"
                  accept={IMAGE_FILE_ACCEPT}
                  capture="user"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleTryOnFileSelected(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <input 
                  ref={galleryInputRef}
                  type="file"
                  accept={IMAGE_FILE_ACCEPT}
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleTryOnFileSelected(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    style={{
                      flex: 1,
                      backgroundColor: '#FFFFFF',
                      color: 'var(--burgundy, #6B1D2F)',
                      border: '2px solid var(--burgundy, #6B1D2F)',
                      borderRadius: '14px',
                      padding: '12px 14px',
                      fontSize: '0.95rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      boxShadow: '0 2px 8px rgba(107, 29, 47, 0.08)',
                      transition: 'all 0.2s'
                    }}
                    onMouseOver={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--burgundy, #6B1D2F)';
                      e.currentTarget.style.color = '#FFFFFF';
                    }}
                    onMouseOut={(e) => {
                      e.currentTarget.style.backgroundColor = '#FFFFFF';
                      e.currentTarget.style.color = 'var(--burgundy, #6B1D2F)';
                    }}
                  >
                    <span>جرّبي الآن</span>
                    <Sparkles size={18} />
                  </button>

                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    style={{
                      backgroundColor: '#F8FAFC',
                      color: '#475569',
                      border: '1px solid #CBD5E1',
                      borderRadius: '14px',
                      padding: '12px 14px',
                      fontSize: '0.88rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px'
                    }}
                    title="اختيار صورة من المعرض"
                  >
                    <ImageIcon size={18} />
                    <span>المعرض</span>
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Trust Guarantees */}
          <div className="mazyoud-pdp-guarantees">
            <div className="guarantee-item">
              <Truck size={20} style={{ marginLeft: '10px' }} />
              <div>
                <h4>توصيل سريع لـ 58 ولاية</h4>
                <p>Livraison rapide à domicile</p>
              </div>
            </div>
            <div className="guarantee-item">
              <ShieldCheck size={20} style={{ marginLeft: '10px' }} />
              <div>
                <h4>الدفع عند الاستلام</h4>
                <p>Paiement cash à la livraison</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Linked Products (Cross-sell) */}
      {linkedProducts.length > 0 && (
        <div style={{ marginTop: '40px', background: '#F8FAFC', padding: '24px', borderRadius: '16px', border: '1px dashed #CBD5E1', direction: 'rtl' }}>
          <h3 style={{ fontSize: '1.25rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            ✨ اشتري معه أيضاً (Frequently Bought Together)
          </h3>
          <p style={{ fontSize: '0.85rem', color: '#64748B', marginBottom: '20px' }}>
            اقتراحات مميزة تناسب هذا المنتج وتكمل أناقتك:
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '20px' }}>
            {linkedProducts.map(lp => {
              const firstImage = lp.images?.[0] || lp.image || '';
              
              return (
                <div 
                  key={lp.id} 
                  style={{ 
                    background: 'white', 
                    borderRadius: '12px', 
                    padding: '12px', 
                    boxShadow: '0 4px 12px rgba(0,0,0,0.03)', 
                    border: '1px solid #E2E8F0', 
                    display: 'flex', 
                    flexDirection: 'column', 
                    gap: '12px',
                    position: 'relative'
                  }}
                >
                  {firstImage && (
                    <div style={{ position: 'relative', width: '100%', height: '180px', overflow: 'hidden', borderRadius: '8px' }}>
                      <img loading="lazy" decoding="async" src={firstImage} alt={lp.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    </div>
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
                    <h4 style={{ fontSize: '0.92rem', fontWeight: 800, margin: '4px 0', color: '#334155', minHeight: '36px', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', textAlign: 'right' }}>
                      {lp.title}
                    </h4>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', direction: 'ltr' }}>
                      <span style={{ color: 'var(--burgundy)', fontWeight: 900, fontSize: '1rem', direction: 'ltr' }}>
                        {formatPrice(lp.price)} DA
                      </span>
                    </div>
                  </div>
                  
                  <button
                    type="button"
                    onClick={() => {
                      const cv = lp.colorVariants?.[0];
                      const defaultColor = cv?.color || 'Standard';
                      let defaultSize = 'Standard';
                      if (cv?.stock && typeof cv.stock === 'object') {
                        const sizes = Object.keys(cv.stock).filter(sz => cv.stock[sz] > 0);
                        if (sizes.length > 0) defaultSize = sizes[0];
                      } else if (Array.isArray(lp.sizes) && lp.sizes.length > 0) {
                        defaultSize = lp.sizes[0];
                      }
                      
                      onAddToCart(lp, 0, {
                        color: defaultColor,
                        colorHex: cv?.colorHex || '#CBD5E1',
                        size: defaultSize,
                        image: cv?.image || lp.image,
                        qty: 1
                      });
                      showToast("🛒 تمت إضافة المنتج المكمل للسلة! يمكنك تعديل مقاسه ولونه داخل السلة.", 'success');
                    }}
                    style={{
                      background: 'var(--burgundy-dark)',
                      color: 'white',
                      border: 'none',
                      borderRadius: '8px',
                      padding: '10px',
                      fontSize: '0.85rem',
                      fontWeight: 750,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      width: '100%'
                    }}
                  >
                    <Plus size={14} />
                    <span>إضافة للسلة / Ajouter</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Product Ratings & Customer Reviews Section (آراء وتقييمات الزبائن) */}
      <ProductReviewsSection product={product} />

      {/* Virtual Try-On Modal */}
      <VirtualTryOnModal
        isOpen={isTryOnOpen}
        onClose={() => {
          setIsTryOnOpen(false);
          setTryOnImage(null);
        }}
        product={product}
        selectedVariantIdx={selectedVariantIdx !== null ? selectedVariantIdx : 0}
        initialImage={tryOnImage}
        onAddToCart={onAddToCart}
      />
    </div>
  );
}

export default function Storefront({ products, orders = [], settings, onPlaceOrder, onSaveAbandonedOrder = null, onUpdateSettings, onGoToGros, onRouteChange = null }) {
  const [currentCustomer, setCurrentCustomerState] = useState(() => getCurrentCustomer());
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isCustomerDashboardOpen, setIsCustomerDashboardOpen] = useState(false);

  // Clerk Auth state integration
  const { isSignedIn: isClerkSignedIn, user: clerkUser, isLoaded: isClerkLoaded } = useUser();
  const { signOut: clerkSignOut } = useClerk();

  useEffect(() => {
    if (isClerkLoaded && isClerkSignedIn && clerkUser) {
      const email = clerkUser.primaryEmailAddress?.emailAddress || '';
      const existingSession = getCurrentCustomer() || {};
      const activeClerkCust = {
        id: clerkUser.id,
        full_name: clerkUser.fullName || `${clerkUser.firstName || ''} ${clerkUser.lastName || ''}`.trim() || existingSession.full_name || 'زبون المتجر',
        email: email,
        phone: clerkUser.primaryPhoneNumber?.phoneNumber || existingSession.phone || currentCustomer?.phone || localStorage.getItem('customer_phone') || '',
        wilaya: existingSession.wilaya || currentCustomer?.wilaya || localStorage.getItem('customer_wilaya') || '',
        commune: existingSession.commune || currentCustomer?.commune || localStorage.getItem('customer_commune') || '',
        imageUrl: clerkUser.imageUrl,
        isClerk: true
      };
      setCurrentCustomerState(activeClerkCust);
      setCustomerSession(activeClerkCust);

      // Async fetch from Supabase to load any remote saved profile
      const fetchRemote = async () => {
        const remote = await fetchCustomerProfile(activeClerkCust.phone || email || clerkUser.id);
        if (remote) {
          setCurrentCustomerState(prev => {
            const merged = { ...prev, ...remote };
            setCustomerSession(merged);
            return merged;
          });
        }
      };
      fetchRemote();
    } else if (isClerkLoaded && !isClerkSignedIn && currentCustomer?.isClerk) {
      setCurrentCustomerState(null);
      setCustomerSession(null);
    }
  }, [isClerkLoaded, isClerkSignedIn, clerkUser]);

  // Synchronous cache fallback ensures 0ms render latency on mobile and initial visits
  const effectiveProducts = useMemo(() => {
    if (Array.isArray(products) && products.length > 0) return products;
    try {
      const cached = localStorage.getItem('pyjama_products_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch(e) {}
    return INITIAL_PRODUCTS;
  }, [products]);

  const [isStoreReady, setIsStoreReady] = useState(true);

  useEffect(() => {
    setIsStoreReady(true);
  }, []);

  const [realtimeCategories, setRealtimeCategories] = useState(() => {
    try {
      const cached = localStorage.getItem('pyjama_dz_categories_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch(e) {}
    return DEFAULT_CATEGORIES;
  });

  // Categories come directly from App.jsx settings (zero duplicate query or public Realtime WebSocket overhead)

  useEffect(() => {
    if (settings?.categories) {
      let parsed = settings.categories;
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed); } catch(e) {}
      }
      if (Array.isArray(parsed)) {
        setRealtimeCategories(parsed);
        try { localStorage.setItem('pyjama_dz_categories_cache', JSON.stringify(parsed)); } catch(e) {}
      }
    }
  }, [settings?.categories]);

  const categoriesList = useMemo(() => {
    let raw = settings?.categories || realtimeCategories;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch (e) { raw = null; }
    }
    let list = Array.isArray(raw)
      ? [...raw]
      : [...DEFAULT_CATEGORIES];

    const isCustomCatImg = (val) =>
      typeof val === 'string' &&
      val.trim() !== '' &&
      !val.includes('images.unsplash.com') &&
      !val.trim().startsWith('/categories/');

    if (!list.some(c => c.id === 'all')) {
      list.unshift({ id: 'all', title: 'TOUT VOIR', icon: '', image: '' });
    }
    if (!list.some(c => c.id === 'hot_sale')) {
      list.splice(1, 0, { id: 'hot_sale', title: 'HOT SALE / الأكثر مبيعاً', icon: '', badge: '🔥 Tendance', image: '' });
    }
    if (!list.some(c => c.id === 'promo')) {
      list.push({ id: 'promo', title: '% SOLDES', icon: '', image: '' });
    }

    return list.map(c => {
      const customImage = isCustomCatImg(c.image) ? c.image : '';
      if (c.id === 'all') {
        return { ...c, title: c.title || 'TOUT VOIR', icon: '', image: customImage };
      }
      if (c.id === 'hot_sale') {
        const title = (!c.title || c.title === 'الأكثر مبيعاً (HOT SALE)' || c.title === '(HOT SALE) الأكثر مبيعاً') 
          ? 'HOT SALE / الأكثر مبيعاً' 
          : c.title;
        return { ...c, title, icon: '', image: customImage };
      }
      if (c.id === 'promo') {
        return { ...c, title: c.title || '% SOLDES', icon: '', image: customImage };
      }
      return { ...c, icon: '', image: customImage };
    });
  }, [settings?.categories, realtimeCategories]);

  const initialUrlRoute = useMemo(() => {
    if (typeof window === 'undefined') return { type: 'home' };
    return parseStorefrontUrl(window.location.pathname, categoriesList, effectiveProducts);
  }, []);

  const [selectedCategory, setSelectedCategory] = useState(() =>
    (initialUrlRoute.type === 'category' || initialUrlRoute.type === 'product')
      ? (initialUrlRoute.categoryId || 'all')
      : 'all'
  );
  const [visibleProductCount, setVisibleProductCount] = useState(12);
  const [searchQuery, setSearchQuery] = useState('');
  const [tempSearchQuery, setTempSearchQuery] = useState('');
  const [isPhoneModalOpen, setIsPhoneModalOpen] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [activeDetailProduct, setActiveDetailProduct] = useState(() =>
    initialUrlRoute.type === 'product' ? initialUrlRoute.product : null
  );
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [mobileMenuTab, setMobileMenuTab] = useState('categories');
  const [isBottomSearchOpen, setIsBottomSearchOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState(null);

  const [isReclamationOpen, setIsReclamationOpen] = useState(false);
  const [isTariffsModalOpen, setIsTariffsModalOpen] = useState(false);
  const [isAboutModalOpen, setIsAboutModalOpen] = useState(false);
  const [isFaqModalOpen, setIsFaqModalOpen] = useState(false);
  const [isReturnPolicyModalOpen, setIsReturnPolicyModalOpen] = useState(false);
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [isExchangeModalOpen, setIsExchangeModalOpen] = useState(false);
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [isTermsModalOpen, setIsTermsModalOpen] = useState(false);
  const [activePage, setActivePage] = useState(() => {
    if (initialUrlRoute.type === 'static_page') return initialUrlRoute.page;
    if (initialUrlRoute.type === 'category') return 'shop';
    return null;
  }); // 'about', 'shop', etc.
  const [categoryOrigin, setCategoryOrigin] = useState('shop'); // 'shop' or 'home'
  // Mobile Phone Hardware / Gesture Back Button & Deep-Link URL Router Support (History API)
  const savedHomeScrollPosRef = useRef(0);
  const savedCatalogScrollPosRef = useRef(0);
  const productBackPushedRef = useRef(false);
  const menuBackPushedRef = useRef(false);
  const tariffsBackPushedRef = useRef(false);
  const authBackPushedRef = useRef(false);
  const custDashBackPushedRef = useRef(false);
  const reclamationBackPushedRef = useRef(false);
  const flushAbandonedOrderRef = useRef(null);
  const isPopStateNavigatingRef = useRef(false);
  const deepLinkHydratedRef = useRef(initialUrlRoute.type !== 'not_found');
  const latestRouterCtxRef = useRef({ categoriesList, effectiveProducts, activeDetailProduct, onRouteChange });
  latestRouterCtxRef.current = { categoriesList, effectiveProducts, activeDetailProduct, onRouteChange };

  // 1a. Hydrate deep-linked /<category> or /<category>/<product> on cold visits once products finish loading
  useEffect(() => {
    if (deepLinkHydratedRef.current) return;
    if (!Array.isArray(effectiveProducts) || effectiveProducts.length === 0) return;

    const resolved = parseStorefrontUrl(window.location.pathname, categoriesList, effectiveProducts);
    deepLinkHydratedRef.current = true;

    if (resolved.type === 'product') {
      isPopStateNavigatingRef.current = true;
      setSelectedCategory(resolved.categoryId || 'all');
      setActivePage(null);
      setActiveDetailProduct(resolved.product);
    } else if (resolved.type === 'category') {
      isPopStateNavigatingRef.current = true;
      setSelectedCategory(resolved.categoryId);
      setCategoryOrigin('home');
      setActivePage('shop');
      setActiveDetailProduct(null);
    }
  }, [effectiveProducts, categoriesList]);

  // 1b. Sync Storefront State -> Browser URL Bar (/, /<category>, /<category>/<product>, /about, etc.)
  useEffect(() => {
    if (typeof window === 'undefined' || !deepLinkHydratedRef.current) return;

    if (isPopStateNavigatingRef.current) {
      isPopStateNavigatingRef.current = false;
      return;
    }

    let targetPath = '/';
    if (activeDetailProduct) {
      targetPath = buildProductPath(
        activeDetailProduct,
        categoriesList,
        effectiveProducts,
        selectedCategory !== 'all' ? selectedCategory : null
      );
    } else if (activePage && activePage !== 'shop') {
      targetPath = `/${activePage}`;
    } else if (selectedCategory && selectedCategory !== 'all') {
      targetPath = buildCategoryPath(selectedCategory, categoriesList);
    } else if (activePage === 'shop') {
      targetPath = '/shop';
    }

    const normPath = (p) => {
      try {
        return decodeURIComponent(p || '/').toLowerCase().replace(/\/+$/, '') || '/';
      } catch {
        return (p || '/').toLowerCase().replace(/\/+$/, '') || '/';
      }
    };

    const currentNorm = normPath(window.location.pathname);
    const targetNorm = normPath(targetPath);

    if (currentNorm !== targetNorm) {
      if (activeDetailProduct && !productBackPushedRef.current) {
        savedCatalogScrollPosRef.current = window.scrollY || document.documentElement.scrollTop || 0;
        productBackPushedRef.current = true;
      } else if (!activeDetailProduct) {
        productBackPushedRef.current = false;
      }

      const nextState = { pyjama_route: true, ...(activeDetailProduct ? { pyjama_modal: 'product' } : {}) };
      if (window.history.state?.pyjama_modal === 'menu') {
        menuBackPushedRef.current = false;
        window.history.replaceState(nextState, '', targetPath);
      } else {
        window.history.pushState(nextState, '', targetPath);
      }
      onRouteChange?.(targetPath);
    }
  }, [activeDetailProduct, selectedCategory, activePage, categoriesList, effectiveProducts, onRouteChange]);

  // 1c. Sync Browser Back / Forward Buttons (popstate) -> Storefront State
  useEffect(() => {
    const handleRoutePopState = () => {
      const {
        categoriesList: cats,
        effectiveProducts: prods,
        activeDetailProduct: curProd,
        onRouteChange: notifyApp
      } = latestRouterCtxRef.current;

      const pathname = window.location.pathname || '/';
      notifyApp?.(pathname);

      const resolved = parseStorefrontUrl(pathname, cats, prods);

      // If closing an overlay drawer (cart, menu, auth) left pathname on the exact same product, keep PDP untouched
      if (resolved.type === 'product' && curProd && String(curProd.id) === String(resolved.product.id)) {
        return;
      }

      isPopStateNavigatingRef.current = true;

      if (curProd && resolved.type !== 'product') {
        flushAbandonedOrderRef.current?.(false, true);
        productBackPushedRef.current = false;
      }

      if (resolved.type === 'product') {
        setSelectedCategory(resolved.categoryId || 'all');
        setActivePage(null);
        setActiveDetailProduct(resolved.product);
      } else if (resolved.type === 'category') {
        setActiveDetailProduct(null);
        setSelectedCategory(resolved.categoryId);
        setActivePage('shop');
        const restoreY = savedCatalogScrollPosRef.current || 0;
        setTimeout(() => window.scrollTo({ top: restoreY, behavior: 'instant' }), 30);
      } else if (resolved.type === 'static_page') {
        setActiveDetailProduct(null);
        if (resolved.page !== 'shop') setSelectedCategory('all');
        setActivePage(resolved.page);
      } else {
        setActiveDetailProduct(null);
        setSelectedCategory('all');
        setActivePage(null);
        const restoreHomeY = savedHomeScrollPosRef.current || 0;
        setTimeout(() => window.scrollTo({ top: restoreHomeY, behavior: 'instant' }), 30);
      }
    };

    window.addEventListener('popstate', handleRoutePopState);
    return () => window.removeEventListener('popstate', handleRoutePopState);
  }, []);

  // Keep active product detail view in sync with fresh catalog data (price, stock, visibility)
  useEffect(() => {
    if (activeDetailProduct) {
      const freshProd = (effectiveProducts || []).find(p => p.id === activeDetailProduct.id);
      if (freshProd) {
        if (isProductHiddenFromStore(freshProd)) {
          setActiveDetailProduct(null);
        } else if (
          Number(freshProd.price) !== Number(activeDetailProduct.price) ||
          Number(freshProd.oldPrice || 0) !== Number(activeDetailProduct.oldPrice || 0) ||
          freshProd.title !== activeDetailProduct.title ||
          freshProd.description !== activeDetailProduct.description ||
          freshProd.colorVariants !== activeDetailProduct.colorVariants
        ) {
          setActiveDetailProduct(freshProd);
        }
      }
    }
  }, [activeDetailProduct, effectiveProducts]);

  // Keep cart item unit prices in sync if a product price changed after being added
  useEffect(() => {
    if (!Array.isArray(effectiveProducts) || effectiveProducts.length === 0) return;
    setCartItems(prev => {
      if (!Array.isArray(prev) || prev.length === 0) return prev;
      let changed = false;
      const next = prev.map(item => {
        const freshProd = effectiveProducts.find(p => p.id === item.productId);
        if (freshProd && Number(freshProd.price) !== Number(item.price)) {
          changed = true;
          return { ...item, price: freshProd.price, _productRef: freshProd };
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, [effectiveProducts]);

  // Close mobile drawer without triggering history.back() when navigating to a new category or page
  const closeMobileMenuForNavigation = () => {
    menuBackPushedRef.current = false;
    setIsMobileMenuOpen(false);
  };

  // 3. Mobile Hamburger Menu History Handler
  useEffect(() => {
    if (isMobileMenuOpen) {
      window.history.pushState({ pyjama_modal: 'menu' }, '');
      menuBackPushedRef.current = true;

      const handlePopState = () => {
        menuBackPushedRef.current = false;
        setIsMobileMenuOpen(false);
      };

      window.addEventListener('popstate', handlePopState);
      return () => {
        window.removeEventListener('popstate', handlePopState);
        if (menuBackPushedRef.current && window.history.state?.pyjama_modal === 'menu') {
          menuBackPushedRef.current = false;
          window.history.back();
        }
      };
    }
  }, [isMobileMenuOpen]);

  // 4. Delivery Tariffs Modal History Handler
  useEffect(() => {
    if (isTariffsModalOpen) {
      window.history.pushState({ pyjama_modal: 'tariffs' }, '');
      tariffsBackPushedRef.current = true;

      const handlePopState = () => {
        tariffsBackPushedRef.current = false;
        setIsTariffsModalOpen(false);
      };

      window.addEventListener('popstate', handlePopState);
      return () => {
        window.removeEventListener('popstate', handlePopState);
        if (tariffsBackPushedRef.current && window.history.state?.pyjama_modal === 'tariffs') {
          tariffsBackPushedRef.current = false;
          window.history.back();
        }
      };
    }
  }, [isTariffsModalOpen]);

  // 5. Customer Login / OTP Modal History Handler
  useEffect(() => {
    if (isAuthModalOpen) {
      window.history.pushState({ pyjama_modal: 'auth' }, '');
      authBackPushedRef.current = true;

      const handlePopState = () => {
        authBackPushedRef.current = false;
        setIsAuthModalOpen(false);
      };

      window.addEventListener('popstate', handlePopState);
      return () => {
        window.removeEventListener('popstate', handlePopState);
        if (authBackPushedRef.current && window.history.state?.pyjama_modal === 'auth') {
          authBackPushedRef.current = false;
          window.history.back();
        }
      };
    }
  }, [isAuthModalOpen]);

  // 6. Customer Dashboard Modal History Handler
  useEffect(() => {
    if (isCustomerDashboardOpen) {
      window.history.pushState({ pyjama_modal: 'cust_dash' }, '');
      custDashBackPushedRef.current = true;

      const handlePopState = () => {
        custDashBackPushedRef.current = false;
        setIsCustomerDashboardOpen(false);
      };

      window.addEventListener('popstate', handlePopState);
      return () => {
        window.removeEventListener('popstate', handlePopState);
        if (custDashBackPushedRef.current && window.history.state?.pyjama_modal === 'cust_dash') {
          custDashBackPushedRef.current = false;
          window.history.back();
        }
      };
    }
  }, [isCustomerDashboardOpen]);

  // 7. Auto-fill customer details in Reclamation if logged in
  useEffect(() => {
    if (isReclamationOpen && currentCustomer) {
      if (!reclamationName && currentCustomer.full_name) {
        setReclamationName(currentCustomer.full_name);
      }
      if (!reclamationWhatsapp && currentCustomer.phone) {
        setReclamationWhatsapp(currentCustomer.phone);
      }
    }
  }, [isReclamationOpen, currentCustomer]);

  useEffect(() => {
    if (activeDetailProduct || activePage) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
      window.scrollTo(0, 0);
    }
  }, [activeDetailProduct, activePage]);
  const [reclamationName, setReclamationName] = useState('');
  const [reclamationWhatsapp, setReclamationWhatsapp] = useState('');
  const [reclamationMessage, setReclamationMessage] = useState('');
  const [isSubmittingReclamation, setIsSubmittingReclamation] = useState(false);

  const scrollToFaqSection = () => {
    setActivePage(null);
    setSelectedCategory('all');
    setSearchQuery('');
    setTempSearchQuery('');
    setActiveDetailProduct(null);
    setIsMobileMenuOpen(false);

    const animateScrollTo = (targetY, duration = 750) => {
      const startY = window.pageYOffset || document.documentElement.scrollTop;
      const distance = targetY - startY;
      let startTime = null;

      const easeInOutCubic = (t) => {
        return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      };

      const step = (currentTime) => {
        if (!startTime) startTime = currentTime;
        const timeElapsed = currentTime - startTime;
        const progress = Math.min(timeElapsed / duration, 1);
        const easeProgress = easeInOutCubic(progress);

        window.scrollTo(0, startY + distance * easeProgress);

        if (timeElapsed < duration) {
          requestAnimationFrame(step);
        }
      };

      requestAnimationFrame(step);
    };

    setTimeout(() => {
      const faqElem = document.getElementById('faq-section') || document.querySelector('.storefront-faq-container');
      if (faqElem) {
        const titleElem = faqElem.querySelector('.section-title-wrapper') || faqElem;
        const headerOffset = 140; // Perfect offset so section title <h2>الأسئلة الشائعة / FAQ</h2> is 100% visible
        const rect = titleElem.getBoundingClientRect();
        const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
        const targetY = Math.max(0, rect.top + scrollTop - headerOffset);

        animateScrollTo(targetY, 750);
      }
    }, 120);
  };

  const handleReclamationSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingReclamation) return;
    if (!reclamationName.trim() || !reclamationWhatsapp.trim() || !reclamationMessage.trim()) {
      alert('الرجاء ملء جميع الخانات المتاحة.');
      return;
    }
    setIsSubmittingReclamation(true);
    try {
      // 1. Guaranteed RLS-free insert into 'orders' table using valid DB columns (Works 100% on all mobile devices without auth)
      const orderRecPayload = {
        clientName: reclamationName.trim(),
        phone: reclamationWhatsapp.trim(),
        wilaya: 'الجزائر العاصمة',
        commune: 'قسم الشكاوى والملاحظات',
        deliveryMode: 'reclamation',
        deliveryCompany: 'RECLAMATION',
        product: reclamationMessage.trim(),
        price: 0,
        quantity: 1,
        status: 'nouvelle',
        archived: false,
        date: new Date().toISOString().split('T')[0]
      };

      const { data: insertedRecOrder } = await supabase.from('orders').insert([orderRecPayload]).select().single();
      const recId = insertedRecOrder?.id || ('REC-' + Date.now());

      const recPayload = {
        id: recId,
        clientName: reclamationName.trim(),
        whatsappNumber: reclamationWhatsapp.trim(),
        message: reclamationMessage.trim(),
        status: 'nouvelle',
        createdAt: new Date().toISOString()
      };

      // 2. Direct insert into dedicated 'reclamations' table if present
      try {
        await supabase.from('reclamations').insert([recPayload]);
      } catch (e) {}

      // 3. Fallback to settings update with matching ID and phone+msg deduplication
      try {
        let freshReclamations = Array.isArray(settings?.reclamations) ? settings.reclamations : [];
        const cleanPrev = freshReclamations.filter(r => {
          const samePhone = String(r.whatsappNumber || r.phone || '').replace(/\D/g, '').slice(-9) === reclamationWhatsapp.trim().replace(/\D/g, '').slice(-9);
          const sameMsg = String(r.message || '').trim().toLowerCase() === reclamationMessage.trim().toLowerCase();
          return !(samePhone && sameMsg);
        });
        await onUpdateSettings({ reclamations: [recPayload, ...cleanPrev] });
      } catch (e) {}

      setReclamationName('');
      setReclamationWhatsapp('');
      setReclamationMessage('');
      setIsReclamationOpen(false);
      
      alert('تم إرسال رسالتك بنجاح! شكراً لتواصلك معنا.');
    } catch (err) {
      console.error('Error submitting reclamation:', err);
      alert('حدث خطأ أثناء إرسال الشكوى. الرجاء المحاولة مرة أخرى.');
    } finally {
      setIsSubmittingReclamation(false);
    }
  };

  const liveSearchResults = useMemo(() => {
    if (!tempSearchQuery.trim()) return [];
    const q = tempSearchQuery.toLowerCase().trim();
    return products.filter(p => {
      if (!p) return false;
      if (!p.category || p.category.includes('__')) return false;
      if (getProductTotalStock(p) <= 0) return false;
      const cleanDesc = (p.description || '').split('|||')[0].toLowerCase();
      return (p.title && p.title.toLowerCase().startsWith(q)) ||
             (p.category && p.category.toLowerCase().startsWith(q)) ||
             cleanDesc.includes(q);
    }).slice(0, 15);
  }, [tempSearchQuery, products]);

  const scrollToProductsGrid = (delay = 60) => {
    setTimeout(() => {
      const el = document.getElementById('products-grid-anchor');
      if (el) {
        const yOffset = -70;
        const targetY = Math.max(0, el.getBoundingClientRect().top + window.scrollY + yOffset);
        window.scrollTo({ top: targetY, behavior: 'smooth' });
      } else {
        window.scrollTo({ top: 320, behavior: 'smooth' });
      }
    }, delay);
  };

  const executeSearch = () => {
    setIsSearchFocused(false);
    setSearchQuery(tempSearchQuery);
    setSelectedCategory('all');
    setActiveDetailProduct(null);
    scrollToProductsGrid(100);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      executeSearch();
    }
  };
  
  // Cart State
  const [cartItems, setCartItems] = useState([]);
  
  const getCartItemPrice = (item) => {
    if (!item) return 0;
    let bulkPrice5 = 0;
    const prodRef = item._productRef;
    if (prodRef && prodRef.description) {
      try {
        const parts = prodRef.description.split('|||');
        if (parts[1]) {
          const meta = JSON.parse(parts[1]);
          bulkPrice5 = Number(meta.bulkPrice5 || 0);
        }
      } catch (e) {}
    }
    
    if (bulkPrice5 > 0) {
      const totalQty = cartItems
        .filter(it => it.productId === item.productId || (it._productRef && it._productRef.title === prodRef?.title))
        .reduce((sum, it) => sum + (it.qty || 0), 0);
      
      if (totalQty >= 5) {
        return bulkPrice5;
      }
    }
    return Number(item.price || 0);
  };

  const cartTotal = useMemo(() => {
    return cartItems.reduce((acc, item) => acc + (getCartItemPrice(item) * item.qty), 0);
  }, [cartItems]);

  const isFreeShippingEligible = cartTotal >= 10000;
  const getItemSizeStock = (item, productsList) => {
    if (!item || !Array.isArray(productsList)) return -1;
    const matchedProd = productsList.find(p => p.id === item.productId || (p.title || '').toLowerCase() === (item.title || '').toLowerCase()) || productsList[0];
    if (!matchedProd) return -1;

    const colorVariants = matchedProd.colorVariants || matchedProd.colorvariants || [];
    const matchedVariant = colorVariants.find(cv => {
      const cvName = (cv.name || cv.color || '').toLowerCase();
      const itemColor = (item.color || '').toLowerCase();
      return cvName && itemColor && (cvName === itemColor || cvName.includes(itemColor) || itemColor.includes(cvName));
    }) || colorVariants[0];

    if (matchedVariant && matchedVariant.stock && item.size && matchedVariant.stock[item.size] !== undefined) {
      return Number(matchedVariant.stock[item.size] ?? 0);
    }
    if (matchedProd.stock && item.size && matchedProd.stock[item.size] !== undefined) {
      return Number(matchedProd.stock[item.size] ?? 0);
    }
    return -1;
  };

  const [isCartOpen, setIsCartOpen] = useState(false);
  const cartBackPushedRef = useRef(false);

  // 8. Cart Slide-over Drawer History Handler
  useEffect(() => {
    if (isCartOpen) {
      window.history.pushState({ pyjama_modal: 'cart' }, '');
      cartBackPushedRef.current = true;

      const handlePopState = () => {
        flushAbandonedOrderRef.current?.(false, true);
        cartBackPushedRef.current = false;
        setIsCartOpen(false);
      };

      window.addEventListener('popstate', handlePopState);
      return () => {
        window.removeEventListener('popstate', handlePopState);
        if (cartBackPushedRef.current && window.history.state?.pyjama_modal === 'cart') {
          cartBackPushedRef.current = false;
          window.history.back();
        }
      };
    }
  }, [isCartOpen]);

  const [checkoutStep, setCheckoutStep] = useState(false);
  const [orderSuccess, setOrderSuccess] = useState(false);
  const [categoryLimits, setCategoryLimits] = useState({});
  
  // Waitlist modal state for cart out-of-stock items
  const [waitlistModalItem, setWaitlistModalItem] = useState(null);
  const [waitlistName, setWaitlistName] = useState('');
  const [waitlistPhone, setWaitlistPhone] = useState('');
  const [waitlistLoading, setWaitlistLoading] = useState(false);
  const [waitlistError, setWaitlistError] = useState('');
  const [waitlistSuccess, setWaitlistSuccess] = useState(false);

  const handleWaitlistSubmit = async (e) => {
    e.preventDefault();
    if (!waitlistModalItem) return;
    if (!waitlistName || waitlistName.trim().length < 2) {
      setWaitlistError('يرجى كتابة الاسم واللقب الكامل.');
      return;
    }
    const cleanPhone = waitlistPhone.replace(/\D/g, '');
    if (!/^(05|06|07)\d{8}$/.test(cleanPhone) && !/^213(5|6|7)\d{8}$/.test(cleanPhone)) {
      setWaitlistError('يرجى إدخال رقم هاتف جزائري مكون من 10 أرقام ويبدأ بـ 05 أو 06 أو 07 (مثال: 0771335039).');
      return;
    }

    setWaitlistLoading(true);
    setWaitlistError('');

    try {
      const formattedPhone = cleanPhone.length === 10 ? cleanPhone : '0' + cleanPhone.slice(-9);
      const SUPABASE_URL = 'https://qnbwyblbxtwubmuejwtp.supabase.co';
      const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFuYnd5YmxieHR3dWJtdWVqd3RwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMxMDEwMDUsImV4cCI6MjA5ODY3NzAwNX0.CyhfuvI0IW1hxwDEkcih54uIH6T2kSU1pH_OPOz7Eoo';

      await fetch(`${SUPABASE_URL}/rest/v1/waitlist`, {
        method: 'POST',
        headers: {
          'apikey': SUPABASE_KEY,
          'Authorization': `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          client_name: waitlistName.trim(),
          whatsapp_number: formattedPhone,
          product_id: waitlistModalItem.productId,
          product_title: waitlistModalItem.title,
          color: waitlistModalItem.color,
          size: waitlistModalItem.size,
          status: 'pending',
          created_at: new Date().toISOString()
        })
      });

      // Record waitlist request timestamp lock in settings table so restock notify API handles multiple registrations cleanly
      const last8Digits = formattedPhone.replace(/\D/g, '').slice(-8);
      if (last8Digits) {
        try {
          await fetch(`${SUPABASE_URL}/rest/v1/settings`, {
            method: 'POST',
            headers: {
              'apikey': SUPABASE_KEY,
              'Authorization': `Bearer ${SUPABASE_KEY}`,
              'Content-Type': 'application/json',
              'Prefer': 'resolution=merge-duplicates'
            },
            body: JSON.stringify({ key: `waitlist_req_${last8Digits}`, value: String(Date.now()) })
          });
        } catch (e) {}
      }

      // Send INSTANT (فَمْ فَمْ) WhatsApp notification to customer
      fetch('/api/send-order-whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isWaitlist: true,
          clientName: waitlistName.trim(),
          phone: formattedPhone,
          product: `${waitlistModalItem.title || ''} (${waitlistModalItem.color || 'اللون الافتراضي'}) [المقاس: ${waitlistModalItem.size || ''}]`
        })
      }).catch(e => console.error('Error triggering waitlist WhatsApp notification:', e));

      setWaitlistSuccess(true);
      const itemToRemove = waitlistModalItem;
      setTimeout(() => {
        removeCartItem(itemToRemove.cartItemId);
        setWaitlistModalItem(null);
        setWaitlistSuccess(false);
        setWaitlistName('');
        setWaitlistPhone('');
        showToast('✅ تم تسجيل رقمك بنجاح! تم إرسال رسالة تأكيد عبر الواتساب وسنخبرك فور توفر السلعة.');
      }, 1500);
    } catch (err) {
      setWaitlistError('حدث خطأ أثناء التسجيل. يرجى المحاولة مجدداً.');
    } finally {
      setWaitlistLoading(false);
    }
  };

  const top10HotSaleProductIds = useMemo(() => {
    try {
      const salesMap = {};
      const validOrders = Array.isArray(orders) ? orders.filter(o => o && o.status !== 'annulee') : [];

      validOrders.forEach(ord => {
        if (ord && Array.isArray(ord.items)) {
          ord.items.forEach(item => {
            const pId = String(item.productId || item.id || '');
            if (pId) {
              const qty = Number(item.qty || item.quantity || 1);
              salesMap[pId] = (salesMap[pId] || 0) + qty;
            }
          });
        }
      });

      const retailProducts = (Array.isArray(products) ? products : []).filter(p => {
        if (!p) return false;
        if (p.isGrosOnly || p.category === 'gros' || (p.category && String(p.category).startsWith('gros__'))) return false;
        return true;
      });

      const sortedRetailProducts = [...retailProducts].sort((a, b) => {
        const salesA = salesMap[String(a.id)] || 0;
        const salesB = salesMap[String(b.id)] || 0;
        return salesB - salesA;
      });

      return sortedRetailProducts.slice(0, 10).map(p => String(p.id));
    } catch(e) {}

    return (Array.isArray(products) ? products : []).slice(0, 10).map(p => String(p.id));
  }, [orders, products]);

  // Form fields with persistent storage for returning mobile customers
  const [clientName, setClientName] = useState(() => {
    try { return localStorage.getItem('customer_name') || ''; } catch(e) { return ''; }
  });
  const [phone, setPhone] = useState(() => {
    try { return localStorage.getItem('customer_phone') || ''; } catch(e) { return ''; }
  });
  const [wilaya, setWilaya] = useState(() => {
    try { return localStorage.getItem('customer_wilaya') || ALGERIA_WILAYAS[15]; } catch(e) { return ALGERIA_WILAYAS[15]; }
  });
  const [deliveryMode, setDeliveryMode] = useState(''); // Empty initially so customer explicitly chooses Home vs Bureau
  const [deliveryCompany, setDeliveryCompany] = useState(''); // Empty initially so customer explicitly chooses Yalidine vs ZR

  const isBureauDelivery = useMemo(() => checkIsBureauDelivery(deliveryMode), [deliveryMode]);

  const [selectedOffice, setSelectedOffice] = useState('');

  const availableOfficesForWilaya = useMemo(
    () => getDeliveryOfficesForWilaya(wilaya, deliveryCompany),
    [wilaya, deliveryCompany]
  );

  // Keep Stop Desk office selection empty initially so customer must explicitly choose their agency
  useEffect(() => {
    setSelectedOffice('');
  }, [wilaya, deliveryCompany]);

  const availableCommunes = useMemo(() => {
    return getCommunesForWilaya(wilaya);
  }, [wilaya]);

  const [commune, setCommune] = useState(() => {
    try {
      const saved = localStorage.getItem('customer_commune');
      if (saved) return saved;
    } catch(e) {}
    const initialWilaya = (() => {
      try { return localStorage.getItem('customer_wilaya') || ALGERIA_WILAYAS[15]; } catch(e) { return ALGERIA_WILAYAS[15]; }
    })();
    const defaultCommunes = getCommunesForWilaya(initialWilaya);
    return defaultCommunes && defaultCommunes.length > 0 ? defaultCommunes[0] : '';
  });

  useEffect(() => {
    if (availableCommunes && availableCommunes.length > 0) {
      if (!commune || !availableCommunes.includes(commune)) {
        setCommune(availableCommunes[0]);
        try { localStorage.setItem('customer_commune', availableCommunes[0]); } catch(e) {}
      }
    }
  }, [wilaya, availableCommunes]);

  // Auto-fill logged in customer details for 1-click checkout
  useEffect(() => {
    if (currentCustomer) {
      if (currentCustomer.full_name && !clientName) {
        setClientName(currentCustomer.full_name);
        try { localStorage.setItem('customer_name', currentCustomer.full_name); } catch(e) {}
      }
      if (currentCustomer.phone && !phone) {
        setPhone(currentCustomer.phone);
        try { localStorage.setItem('customer_phone', currentCustomer.phone); } catch(e) {}
      }
      if (currentCustomer.wilaya && ALGERIA_WILAYAS.includes(currentCustomer.wilaya)) {
        setWilaya(currentCustomer.wilaya);
        try { localStorage.setItem('customer_wilaya', currentCustomer.wilaya); } catch(e) {}
      }
      if (currentCustomer.commune) {
        setCommune(currentCustomer.commune);
        try { localStorage.setItem('customer_commune', currentCustomer.commune); } catch(e) {}
      }
    }
  }, [currentCustomer]);

  const { yalidineRate, zrRate, deliveryFee: calculatedDeliveryFee } = useMemo(
    () => computeShippingFees({ wilaya, deliveryMode, deliveryCompany, subtotal: cartTotal }),
    [wilaya, deliveryMode, deliveryCompany, cartTotal]
  );

  // Prevent body scroll when cart is open
  useEffect(() => {
    if (isCartOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isCartOpen]);

  // Calculate Top Selling / Trending Hot Sale product IDs strictly from real sales (never 0-sale products)
  const computedHotSaleIds = useMemo(() => {
    const availableRetailProds = (effectiveProducts || []).filter(p => {
      if (!p || (p.category && p.category.includes('__')) || isProductHiddenFromStore(p) || getProductTotalStock(p) <= 0) {
        return false;
      }
      const upperTitle = String(p.title || '').trim().toUpperCase();
      if (upperTitle.includes('SAMPLE')) return false;
      return true;
    });

    const salesCount = {};
    // Seed from server-aggregated soldCount (present on Edge-cached public catalog)
    availableRetailProds.forEach(p => {
      const serverSold = Number(p.soldCount || 0);
      if (serverSold > 0) {
        salesCount[String(p.id)] = serverSold;
      }
    });

    // If full orders array is loaded (e.g. admin session), compute fresh valid sales counts directly
    if (Array.isArray(orders) && orders.length > 0) {
      const liveSales = {};
      const excludedStatuses = new Set(['abandonnee', 'annulee', 'retour', 'account']);
      const prodByTitle = new Map();
      availableRetailProds.forEach(p => {
        const t = String(p.title || '').trim().toUpperCase();
        if (t) prodByTitle.set(t, p);
      });

      orders.forEach(order => {
        if (!order || excludedStatuses.has(order.status) || order.deliveryMode === 'reclamation') return;
        const clientLower = String(order.clientName || '').trim().toLowerCase();
        if (clientLower === 'test' || clientLower === 'اختبار') return;
        if (Array.isArray(order.items)) {
          order.items.forEach(item => {
            if (!item || item.isDiscount || item.isExchangeMeta) return;
            let pId = item.productId || item.id;
            if (!pId) {
              const cleanT = String(item.product || item.title || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim().toUpperCase();
              const matched = prodByTitle.get(cleanT);
              if (matched) pId = matched.id;
            }
            if (pId) {
              const key = String(pId);
              liveSales[key] = (liveSales[key] || 0) + Math.max(1, Number(item.quantity || item.qty) || 1);
            }
          });
        }
      });

      Object.keys(liveSales).forEach(k => {
        salesCount[k] = liveSales[k];
      });
    }

    // Strictly include ONLY products that actually have real sales (prefer >= 3 sold; fallback to >= 1 sold; NEVER 0 sold)
    const withMin3Sales = availableRetailProds.filter(p => (salesCount[String(p.id)] || 0) >= 3);
    const eligibleBestSellers = withMin3Sales.length >= 2
      ? withMin3Sales
      : availableRetailProds.filter(p => (salesCount[String(p.id)] || 0) >= 1);

    eligibleBestSellers.sort((a, b) => {
      const countA = salesCount[String(a.id)] || 0;
      const countB = salesCount[String(b.id)] || 0;
      return countB - countA;
    });

    return eligibleBestSellers.slice(0, 8).map(p => p.id);
  }, [orders, effectiveProducts]);

  const getProductsForCategory = useCallback((cat) => {
    const availableRetail = (effectiveProducts || []).filter(p => p && (!p.category || !p.category.includes('__')) && !isProductHiddenFromStore(p) && getProductTotalStock(p) > 0);
    if (!cat) return availableRetail;

    const cId = (cat.id || '').toLowerCase().trim();
    const cTitle = (cat.title || cat.name || '').toLowerCase().trim();

    if (cId === 'all') return availableRetail;

    if (cId === 'hot' || cId === 'bestseller' || cId === 'hot_sale' || cTitle.includes('hot')) {
      const rankMap = new Map(computedHotSaleIds.map((id, idx) => [String(id), idx]));
      return availableRetail
        .filter(p => rankMap.has(String(p.id)))
        .sort((a, b) => (rankMap.get(String(a.id)) ?? 999) - (rankMap.get(String(b.id)) ?? 999));
    }
    if (cId === 'solde' || cId === 'promo' || cTitle.includes('solde')) {
      return availableRetail.filter(p => p.oldPrice && Number(p.oldPrice) > Number(p.price || 0));
    }

    return availableRetail.filter(p => {
      const pCat = (p.category || '').toLowerCase().trim();
      const pCatId = (p.categoryId || '').toLowerCase().trim();
      if (pCat === cId || pCat === cTitle || pCatId === cId || pCatId === cTitle) return true;
      const mappedGroupId = getProductCategoryGroupId(p.category, categoriesList);
      if (mappedGroupId && (mappedGroupId.toLowerCase().trim() === cId || mappedGroupId.toLowerCase().trim() === cTitle)) return true;
      return false;
    });
  }, [effectiveProducts, computedHotSaleIds, categoriesList]);

  // Helper: Déterminer le timestamp du produit le plus récent dans une catégorie
  const getCategoryLatestProductTime = useCallback((cat) => {
    const prods = getProductsForCategory(cat);
    if (!prods || prods.length === 0) return 0;

    let latestTime = 0;
    for (let i = 0; i < prods.length; i++) {
      const p = prods[i];
      let t = 0;
      if (p.updated_at) {
        const parsed = new Date(p.updated_at).getTime();
        if (!isNaN(parsed) && parsed > 0) t = parsed;
      }
      if (t === 0 && p.created_at) {
        const parsed = new Date(p.created_at).getTime();
        if (!isNaN(parsed) && parsed > 0) t = parsed;
      }
      if (t === 0 && typeof p.id === 'number' && p.id > 1000000000) {
        t = p.id;
      }
      if (t === 0 && typeof p.id === 'string' && !isNaN(Number(p.id)) && Number(p.id) > 1000000000) {
        t = Number(p.id);
      }
      if (t === 0) {
        const idx = effectiveProducts.indexOf(p);
        t = idx >= 0 ? (effectiveProducts.length - idx) : 0;
      }
      if (t > latestTime) {
        latestTime = t;
      }
    }
    return latestTime;
  }, [getProductsForCategory, effectiveProducts]);

  // Seules les catégories qui contiennent des produits disponibles sont affichées sur le site
  // Ordre strict selon la demande de l'utilisateur:
  // 1. HOT SALE toujours premier
  // 2. Les catégories triées par date d'ajout du dernier produit (la catégorie où on vient d'ajouter un produit passe immédiatement en 1ère position après Hot Sale!)
  // 3. SOLDE / PROMO toujours dernier
  const visibleCategoriesList = useMemo(() => {
    // Available retail products that are not hidden and have stock > 0
    const availableRetail = (effectiveProducts || []).filter(p => 
      p && (!p.category || !p.category.includes('__')) && !isProductHiddenFromStore(p) && getProductTotalStock(p) > 0
    );

    const baseList = (Array.isArray(categoriesList) && categoriesList.length > 1) 
      ? categoriesList 
      : DEFAULT_CATEGORIES;

    let active = [];

    if (availableRetail.length > 0) {
      active = baseList.filter(cat => {
        if (!cat) return false;
        if (cat.id === 'all') return true;
        const catProds = getProductsForCategory(cat);
        return catProds && catProds.length > 0;
      });

      // SAFETY GUARANTEE: If retail products exist with stock > 0, NEVER allow active categories to be empty!
      const nonAll = active.filter(c => c && c.id !== 'all');
      if (nonAll.length === 0) {
        const fallbackCat = findCategoryMatch(availableRetail[0]?.category, baseList) || 
                            baseList.find(c => c.id === 'pyjamas-95' || c.id === 'pyjamas') ||
                            { id: 'pyjamas-95', title: 'pyjamas' };
        active.push(fallbackCat);
      }
    } else {
      // If products are loading: show all valid categories immediately at 0ms!
      active = baseList;
    }

    // Save valid active IDs to cache for 0ms subsequent renders
    try {
      const activeIds = active.map(c => c.id).filter(id => id && id !== 'all');
      if (activeIds.length > 0) {
        localStorage.setItem('pyjama_active_cat_ids', JSON.stringify(activeIds));
      }
    } catch(e) {}

    return [...active].sort((a, b) => {
      const aId = (a.id || '').toLowerCase().trim();
      const aTitle = (a.title || a.name || '').toLowerCase().trim();
      const bId = (b.id || '').toLowerCase().trim();
      const bTitle = (b.title || b.name || '').toLowerCase().trim();

      const isAAll = aId === 'all';
      const isBAll = bId === 'all';
      if (isAAll) return -1;
      if (isBAll) return 1;

      const isAHot = aId === 'hot' || aId === 'hot_sale' || aId === 'bestseller' || aTitle.includes('hot');
      const isBHot = bId === 'hot' || bId === 'hot_sale' || bId === 'bestseller' || bTitle.includes('hot');
      const isASolde = aId === 'solde' || aId === 'promo' || aTitle.includes('solde');
      const isBSolde = bId === 'solde' || bId === 'promo' || bTitle.includes('solde');

      // HOT SALE est TOUJOURS PREMIER
      if (isAHot && !isBHot) return -1;
      if (!isAHot && isBHot) return 1;

      // SOLDE / PROMO est TOUJOURS DERNIER
      if (isASolde && !isBSolde) return 1;
      if (!isASolde && isBSolde) return -1;

      // Entre les deux: la catégorie avec le produit le plus récent passe en premier
      const timeA = getCategoryLatestProductTime(a);
      const timeB = getCategoryLatestProductTime(b);
      if (timeA !== timeB) {
        return timeB - timeA;
      }

      return 0;
    });
  }, [categoriesList, getProductsForCategory, getCategoryLatestProductTime, effectiveProducts]);

  useEffect(() => {
    if (!activeDetailProduct && selectedCategory && selectedCategory !== 'all' && visibleCategoriesList.length > 1) {
      const selCatLower = selectedCategory.toLowerCase().trim();
      const exists = visibleCategoriesList.some(c => 
        (c.id && c.id.toLowerCase().trim() === selCatLower) ||
        (c.title && c.title.toLowerCase().trim() === selCatLower) ||
        (c.name && c.name.toLowerCase().trim() === selCatLower)
      );
      if (!exists && effectiveProducts.length > 0) {
        setSelectedCategory('all');
      }
    }
  }, [visibleCategoriesList, selectedCategory, effectiveProducts.length]);

  const filteredProducts = useMemo(() => {
    if (!Array.isArray(effectiveProducts)) return [];

    const availableRetail = effectiveProducts.filter(p => p && (!p.category || !p.category.includes('__')) && !isProductHiddenFromStore(p) && getProductTotalStock(p) > 0);

    // If a search query is active, ignore selectedCategory and search all retail products
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      return availableRetail.filter(p => {
        const cleanDesc = (p.description || '').split('|||')[0].toLowerCase();
        return (p.title && p.title.toLowerCase().startsWith(q)) || 
               (p.category && p.category.toLowerCase().startsWith(q)) ||
               cleanDesc.includes(q);
      });
    }

    if (!selectedCategory || selectedCategory === 'all') {
      return availableRetail;
    }

    const selCatLower = (selectedCategory || '').toLowerCase().trim();
    const targetCat = categoriesList.find(c => c && (
      (c.id && c.id.toLowerCase().trim() === selCatLower) ||
      (c.title && c.title.toLowerCase().trim() === selCatLower) ||
      (c.name && c.name.toLowerCase().trim() === selCatLower)
    )) || { id: selectedCategory };

    return getProductsForCategory(targetCat);
  }, [effectiveProducts, searchQuery, selectedCategory, categoriesList, getProductsForCategory]);

  const handleAddToCart = (product, selectedVariantIndex = 0, customOptions = null) => {
    let defaultColor = 'Couleur Standard';
    let defaultSize = 'Standard';
    let defaultImage = (product.images && product.images.length > 0) ? product.images[0] : product.image;
    let defaultHex = '#CBD5E1';
    let defaultQty = 1;

    if (customOptions) {
      defaultColor = customOptions.color || 'Couleur Standard';
      defaultHex = customOptions.colorHex || '#CBD5E1';
      defaultSize = customOptions.size || 'Standard';
      defaultImage = customOptions.image || defaultImage;
      defaultQty = customOptions.qty || 1;
    } else if (product.colorVariants && product.colorVariants.length > 0) {
      const safeIdx = (selectedVariantIndex !== null && selectedVariantIndex !== undefined && selectedVariantIndex >= 0) ? selectedVariantIndex : 0;
      const variant = product.colorVariants[safeIdx] || product.colorVariants[0];
      defaultColor = variant.color || 'Couleur Standard';
      defaultHex = variant.colorHex || '#CBD5E1';
      if (variant.image) defaultImage = variant.image;
      const availableSizes = variant.stock ? Object.keys(variant.stock) : [];
      defaultSize = availableSizes[0] || product.sizes?.[0] || 'Standard';
    } else {
      defaultSize = product.sizes?.[0] || 'Standard';
    }

    const existingIdx = cartItems.findIndex(item => 
      item.productId === product.id && 
      item.color === defaultColor && 
      item.size === defaultSize
    );

    if (existingIdx !== -1) {
      const updated = [...cartItems];
      updated[existingIdx].qty += defaultQty;
      setCartItems(updated);
    } else {
      const newItem = {
        cartItemId: Date.now() + Math.random(),
        productId: product.id,
        product: product.title,
        sku: product.sku || product.barcode || '',
        barcode: product.barcode || product.sku || '',
        image: defaultImage,
        price: product.price,
        color: defaultColor,
        colorHex: defaultHex,
        size: defaultSize,
        qty: defaultQty,
        _productRef: product // Keep full product to allow variant changes in cart
      };
      setCartItems([...cartItems, newItem]);
    }

    trackMetaAddToCart({
      product,
      quantity: defaultQty,
      unitPrice: product.price,
      variantColor: defaultColor,
      size: defaultSize
    });

    setIsCartOpen(true);
    setCheckoutStep(false);
    setOrderSuccess(false);
  };

  const updateCartItem = (id, field, value) => {
    setCartItems(cartItems.map(item => {
      if (item.cartItemId === id) {
        if (field === 'qty') {
          return { ...item, qty: Math.max(0, Number(value) || 0) };
        }
        if (field === 'colorVariant') {
          const availableSizes = value.stock ? Object.keys(value.stock) : [];
          const nextSize = availableSizes.includes(item.size) ? item.size : (availableSizes[0] || item.size);
          return {
            ...item,
            color: value.color,
            colorHex: value.colorHex || '#CBD5E1',
            image: value.image || item.image,
            size: nextSize
          };
        }
        const updated = { ...item, [field]: value };
        if (field === 'color' && item._productRef?.colorVariants) {
          const matched = item._productRef.colorVariants.find(c => c.color === value);
          if (matched) {
            updated.colorHex = matched.colorHex || '#CBD5E1';
            if (matched.image) updated.image = matched.image;
            if (matched.stock) {
              const sizes = Object.keys(matched.stock);
              if (sizes.length > 0 && !sizes.includes(item.size)) {
                updated.size = sizes[0];
              }
            }
          }
        }
        return updated;
      }
      return item;
    }));
  };

  const removeCartItem = (id) => {
    const newItems = cartItems.filter(item => item.cartItemId !== id);
    setCartItems(newItems);
    if (newItems.length === 0) {
      setCheckoutStep(false); // reset if empty
    }
  };

  /**
   * Shared customer validation & order submission used by both Express PDP Order and Cart Checkout.
   */
  // --- Abandoned Checkout Capture Engine ---
  // Tracks genuine user interaction so returning shoppers with saved localStorage
  // do not trigger false-positive abandoned orders just by browsing products.
  const hasInteractedWithFormRef = useRef(false);
  const justSubmittedOrderRef = useRef(false);
  const abandonedDraftIdRef = useRef(null);
  const abandonedDebounceRef = useRef(null);
  const lastSavedDraftSigRef = useRef('');
  const pdpContextRef = useRef(null);
  const abandonedSaveInFlightRef = useRef(false);
  const codPilotSentForDraftRef = useRef(false);
  const [pdpDraftTick, setPdpDraftTick] = useState(0);

  const markFormInteracted = useCallback(() => {
    hasInteractedWithFormRef.current = true;
    justSubmittedOrderRef.current = false;
  }, []);

  const handlePdpContextChange = useCallback((ctx) => {
    const prev = pdpContextRef.current;
    pdpContextRef.current = ctx;
    if (!ctx) return;
    const changed = !prev ||
      prev.productId !== ctx.productId ||
      prev.color !== ctx.color ||
      prev.size !== ctx.size ||
      prev.qty !== ctx.qty ||
      prev.subtotal !== ctx.subtotal ||
      prev.isCompleted !== ctx.isCompleted;
    if (changed && hasInteractedWithFormRef.current) {
      setPdpDraftTick(t => t + 1);
    }
  }, []);

  const buildAbandonedSnapshot = () => {
    if (!onSaveAbandonedOrder) return null;
    if (!hasInteractedWithFormRef.current || justSubmittedOrderRef.current) return null;

    const cleanPhone = sanitizeAlgerianPhone(phone);
    if (!cleanPhone || !isValidAlgerianPhone(cleanPhone)) return null;

    let draftItems = [];
    let productTitles = '';
    let subtotal = 0;

    const pdp = pdpContextRef.current;
    // Cart drawer takes priority because it renders above the PDP when opened from a product page.
    if (isCartOpen && checkoutStep && cartItems.length > 0 && !orderSuccess) {
      draftItems = cartItems.map(item => ({
        productId: item.productId || '',
        product: item.product,
        color: item.color || 'Couleur Standard',
        size: item.size || 'Standard',
        qty: item.qty || 1,
        price: getCartItemPrice(item),
        sku: item.sku || item.barcode || item._productRef?.sku || item._productRef?.barcode || '',
        barcode: item.barcode || item.sku || ''
      }));
      productTitles = draftItems.map(i => `${i.product} (x${i.qty || 1})`).join(' + ');
      subtotal = Number(cartTotal || 0);
    } else if (activeDetailProduct && pdp && !pdp.isCompleted) {
      draftItems = [{
        productId: pdp.productId,
        product: pdp.productTitle,
        color: pdp.color,
        size: pdp.size,
        qty: pdp.qty,
        price: pdp.unitPrice,
        sku: pdp.sku || pdp.barcode || '',
        barcode: pdp.barcode || pdp.sku || '',
        _incompleteVariant: Boolean(pdp.incompleteVariant)
      }];
      productTitles = `${pdp.productTitle} (x${pdp.qty || 1})`;
      subtotal = Number(pdp.subtotal || 0);
    } else {
      return null;
    }

    if (!draftItems.length) return null;

    const resolvedDeliveryMode = deliveryMode || 'غير محدد';
    const resolvedDeliveryCompany = deliveryCompany || 'غير محدد';
    const resolvedCommune = checkIsBureauDelivery(deliveryMode)
      ? (selectedOffice ? `[BUREAU] ${selectedOffice}` : commune || '')
      : (commune || '');

    return {
      clientName: (clientName || '').trim(),
      phone: cleanPhone,
      wilaya: wilaya || '',
      commune: resolvedCommune,
      deliveryMode: resolvedDeliveryMode,
      deliveryCompany: resolvedDeliveryCompany,
      product: productTitles,
      items: draftItems,
      price: subtotal,
      status: 'abandonnee',
      archived: false
    };
  };

  const flushAbandonedOrder = async (useKeepalive = false, sendToCodPilotOnExit = false) => {
    if (abandonedDebounceRef.current) {
      clearTimeout(abandonedDebounceRef.current);
      abandonedDebounceRef.current = null;
    }
    const snapshot = buildAbandonedSnapshot();
    if (!snapshot) return null;

    const sig = JSON.stringify({
      clientName: snapshot.clientName,
      phone: snapshot.phone,
      wilaya: snapshot.wilaya,
      commune: snapshot.commune,
      deliveryMode: snapshot.deliveryMode,
      deliveryCompany: snapshot.deliveryCompany,
      product: snapshot.product,
      price: snapshot.price,
      items: snapshot.items
    });

    const currentDraftId = abandonedDraftIdRef.current;

    if (sig === lastSavedDraftSigRef.current) {
      if (sendToCodPilotOnExit && currentDraftId && !codPilotSentForDraftRef.current) {
        codPilotSentForDraftRef.current = true;
        await onSaveAbandonedOrder(snapshot, currentDraftId, {
          keepalive: useKeepalive,
          sendToCodPilot: true,
          codpilotOnly: true
        });
      }
      return null;
    }

    if (abandonedSaveInFlightRef.current && !useKeepalive) return null;

    lastSavedDraftSigRef.current = sig;
    const shouldPushCodPilotNow = Boolean(sendToCodPilotOnExit && !codPilotSentForDraftRef.current);
    if (shouldPushCodPilotNow) codPilotSentForDraftRef.current = true;

    abandonedSaveInFlightRef.current = true;
    try {
      const saved = await onSaveAbandonedOrder(snapshot, currentDraftId, {
        keepalive: useKeepalive,
        sendToCodPilot: shouldPushCodPilotNow
      });
      if (saved?.id && !abandonedDraftIdRef.current && !justSubmittedOrderRef.current && hasInteractedWithFormRef.current) {
        abandonedDraftIdRef.current = saved.id;
      }
      return saved;
    } catch (e) {
      if (!useKeepalive) {
        lastSavedDraftSigRef.current = '';
        if (shouldPushCodPilotNow) codPilotSentForDraftRef.current = false;
      }
      return null;
    } finally {
      abandonedSaveInFlightRef.current = false;
    }
  };
  flushAbandonedOrderRef.current = flushAbandonedOrder;

  const closeCartDrawer = () => {
    flushAbandonedOrderRef.current?.(false, true);
    hasInteractedWithFormRef.current = false;
    abandonedDraftIdRef.current = null;
    lastSavedDraftSigRef.current = '';
    codPilotSentForDraftRef.current = false;
    setIsCartOpen(false);
  };

  useEffect(() => {
    hasInteractedWithFormRef.current = false;
    justSubmittedOrderRef.current = false;
    abandonedDraftIdRef.current = null;
    lastSavedDraftSigRef.current = '';
    codPilotSentForDraftRef.current = false;
  }, [activeDetailProduct?.id]);

  useEffect(() => {
    if (!hasInteractedWithFormRef.current || justSubmittedOrderRef.current) return;
    const snapshot = buildAbandonedSnapshot();
    if (!snapshot) return;

    if (abandonedDebounceRef.current) {
      clearTimeout(abandonedDebounceRef.current);
    }
    abandonedDebounceRef.current = setTimeout(() => {
      flushAbandonedOrderRef.current?.(false);
    }, 3500);

    return () => {
      if (abandonedDebounceRef.current) {
        clearTimeout(abandonedDebounceRef.current);
        abandonedDebounceRef.current = null;
      }
    };
  }, [
    clientName,
    phone,
    wilaya,
    commune,
    deliveryMode,
    deliveryCompany,
    selectedOffice,
    isCartOpen,
    checkoutStep,
    orderSuccess,
    cartItems,
    activeDetailProduct?.id,
    pdpDraftTick
  ]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushAbandonedOrderRef.current?.(true, true);
      }
    };
    const handlePageHide = () => {
      flushAbandonedOrderRef.current?.(true, true);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, []);

  const submitOrderWithItems = async ({ orderItems, subtotal, deliveryFee, clearCartAfter = false }) => {
    if (!clientName.trim()) {
      showToast("⚠️ يرجى كتابة الإسم واللقب الكامل", 'warning');
      return null;
    }

    const cleanPhone = sanitizeAlgerianPhone(phone);
    if (!cleanPhone || !isValidAlgerianPhone(cleanPhone)) {
      showToast("⚠️ يرجى إدخال رقم هاتف جزائري صحيح يبدأ بـ 05 أو 06 أو 07 ويتكون من 10 أرقام (مثال: 0771335039)", 'error');
      return null;
    }

    const effectiveCommune = (commune && String(commune).trim())
      ? String(commune).trim()
      : (availableCommunes && availableCommunes.length > 0 ? availableCommunes[0] : 'المركز');

    if (!deliveryMode) {
      showToast("⚠️ يرجى اختيار نوع التوصيل (لباب المنزل أو من المكتب)", 'warning');
      return null;
    }

    if (isBureauDelivery && !selectedOffice) {
      showToast("⚠️ يرجى تحديد مكتب أو فرع الاستلام (Bureau Stop Desk)", 'warning');
      return null;
    }

    if (!deliveryCompany) {
      showToast("⚠️ يرجى اختيار شركة التوصيل (Yalidine أو ZR Express)", 'warning');
      return null;
    }

    if (!Array.isArray(orderItems) || orderItems.length === 0) {
      showToast("⚠️ السلة لا تحتوي على منتجات بكمية أكبر من 0! يرجى إدخال كمية للمنتجات المطلوبة.", 'warning');
      return null;
    }

    try {
      localStorage.setItem('customer_name', clientName.trim());
      localStorage.setItem('customer_phone', cleanPhone);
      localStorage.setItem('customer_wilaya', wilaya);
      localStorage.setItem('customer_commune', effectiveCommune);
    } catch (err) {}

    const productTitles = orderItems.map(i => `${i.product} (x${i.qty})`).join(' + ');

    const finalDeliveryMode = isBureauDelivery
      ? `Livraison Bureau (${selectedOffice || 'المكتب الرئيسي'})`
      : deliveryMode;

    const finalCommune = isBureauDelivery && selectedOffice
      ? `${effectiveCommune} [${selectedOffice}]`
      : effectiveCommune;

    const isZRChosen = deliveryCompany === 'zrexpress' || (selectedOffice && String(selectedOffice).includes('Hub'));
    const finalDeliveryCompany = isZRChosen ? 'zrexpress' : (deliveryCompany || 'yalidine');

    if (abandonedDebounceRef.current) {
      clearTimeout(abandonedDebounceRef.current);
      abandonedDebounceRef.current = null;
    }
    const draftIdToClean = abandonedDraftIdRef.current;

    const newOrder = {
      id: `CMD-${Math.floor(1000 + Math.random() * 9000)}`,
      clientName: clientName.trim(),
      phone: cleanPhone,
      wilaya,
      commune: finalCommune,
      deliveryMode: finalDeliveryMode,
      deliveryCompany: finalDeliveryCompany,
      product: productTitles,
      items: orderItems,
      price: subtotal,
      deliveryFee,
      totalPrice: subtotal + deliveryFee,
      status: "nouvelle",
      archived: false,
      _abandonedDraftId: draftIdToClean
    };

    const result = await onPlaceOrder(newOrder);
    if (result === null) {
      showToast("❌ تعذر تسجيل الطلبية حالياً، يرجى المحاولة مرة أخرى.", 'error');
      return null;
    }

    trackMetaPurchase({
      orderId: result?.id || newOrder.id,
      items: orderItems,
      value: subtotal
    });

    justSubmittedOrderRef.current = true;
    hasInteractedWithFormRef.current = false;
    abandonedDraftIdRef.current = null;
    lastSavedDraftSigRef.current = '';
    codPilotSentForDraftRef.current = false;

    if (clearCartAfter) {
      setOrderSuccess(true);
      setCartItems([]);
    }

    return result ? { ...newOrder, ...result, totalPrice: subtotal + deliveryFee } : newOrder;
  };

  const handleSubmitOrder = async (e) => {
    e.preventDefault();
    const activeCartItems = cartItems.filter(item => item.qty > 0);
    if (activeCartItems.length === 0) {
      showToast("⚠️ السلة لا تحتوي على منتجات بكمية أكبر من 0! يرجى إدخال كمية للمنتجات المطلوبة.", 'warning');
      return;
    }

    const orderItems = activeCartItems.map(item => ({
      productId: item.productId,
      product: item.color !== 'Standard' ? `${item.product} (${item.color})` : item.product,
      color: item.color,
      size: item.size,
      qty: item.qty,
      price: getCartItemPrice(item),
      sku: item.sku || item.barcode || item._productRef?.sku || item._productRef?.barcode || '',
      barcode: item.barcode || item.sku || item._productRef?.barcode || ''
    }));

    await submitOrderWithItems({
      orderItems,
      subtotal: cartTotal,
      deliveryFee: calculatedDeliveryFee,
      clearCartAfter: true
    });
  };

  // Warm Editorial & Quiet Luxury Category Card (1 Category Per Row)
  const CategoryShowcaseCard = React.memo(({ cat, catProducts, onSelectCategory, idx }) => {
    const isSolde = cat.id === 'solde' || cat.id === 'promo' || (cat.title || '').toLowerCase().includes('solde');
    const isHot = cat.id === 'hot' || cat.id === 'bestseller' || (cat.title || '').toLowerCase().includes('hot');

    const catProds = useMemo(() => {
      return getProductsForCategory(cat);
    }, [cat, getProductsForCategory]);

    const matchingCount = catProds.length;

    const categoryImage = useMemo(() => {
      const isCustomImg = (val) =>
        typeof val === 'string' &&
        val.trim() !== '' &&
        !val.includes('images.unsplash.com') &&
        !val.trim().startsWith('/categories/');

      if (isCustomImg(cat.image)) {
        return cat.image.trim();
      }
      if (isCustomImg(cat.thumbnail)) {
        return cat.thumbnail.trim();
      }

      for (const prod of catProds) {
        if (!prod) continue;
        if (Array.isArray(prod.images) && prod.images[0]) return prod.images[0];
        if (typeof prod.image === 'string' && prod.image.trim()) return prod.image.trim();
        if (Array.isArray(prod.colorVariants)) {
          const cvWithImg = prod.colorVariants.find(cv => cv?.image);
          if (cvWithImg?.image) return cvWithImg.image;
        }
      }

      return '';
    }, [cat, catProds]);

    const getEditorialMeta = () => {
      const cId = (cat.id || '').toLowerCase();
      const cTitle = (cat.title || cat.name || '').toLowerCase();
      if (isHot) return { 
        tag: 'Hot Sale 🔥', 
        main: 'Hot Sale', 
        sub: 'عروض وتخفيضات حصرية' 
      };
      if (isSolde) return { 
        tag: 'Promotion 🏷️', 
        main: 'Promotion', 
        sub: 'تخفيضات استثنائية' 
      };
      if (cId.includes('satin') || cTitle.includes('satin') || cTitle.includes('ساتان')) return { 
        tag: 'Collection Soie & Satin ✨', 
        main: 'Satin & Douceur de Luxe', 
        sub: 'بيجامات ساتان حريرية تمنحكِ رقياً وسحراً خاصاً' 
      };
      if (cId.includes('coton') || cTitle.includes('coton') || cTitle.includes('قطن')) return { 
        tag: 'Pur Coton Biologique ☁️', 
        main: 'Coton Confort & Douceur', 
        sub: 'بيجامات قطنية ناعمة ومريحة لنوم هادئ وفاخر' 
      };
      if (cId.includes('robe') || cTitle.includes('robe') || cTitle.includes('روب') || cTitle.includes('mari')) return { 
        tag: 'Sélection Cérémonie & Nuit 👑', 
        main: 'Robes & Ensembles Impériaux', 
        sub: 'أطقم نوم وأرواب عرائس فاخرة بأعلى معايير الجودة' 
      };
      return { 
        tag: 'Édition Exclusive ✨', 
        main: `${cat.title || cat.name}`, 
        sub: 'تشكيلة مختارة بعناية لأناقتكِ اليومية' 
      };
    };

    const editorialMeta = getEditorialMeta();

    return (
      <div 
        className={`mazyoud-framed-category-card ${isSolde ? 'is-solde-promo' : ''} ${isHot ? 'is-hot-sale' : ''}`}
        onClick={() => onSelectCategory(cat.id)}
      >
        {/* Top Header: Badges, Title & Arabic subtitle */}
        <div className="mazyoud-framed-cat-header">
          <div className="mazyoud-framed-cat-meta-row">
            <span className="mazyoud-framed-cat-tag">
              {editorialMeta.tag}
            </span>
            <span className="mazyoud-framed-cat-count">
              {matchingCount > 0 ? `${matchingCount} موديلات متوفرة` : (effectiveProducts.length === 0 ? 'جاري التحميل...' : 'تشكيلة فاخرة')}
            </span>
          </div>

          <h3 className="mazyoud-framed-cat-title">
            {editorialMeta.main}
          </h3>
          <p className="mazyoud-framed-cat-arabic" dir="rtl">
            {editorialMeta.sub}
          </p>
        </div>

        {/* Center: Square Frame for Photo (Full Picture Visible Without Dark Overlays) */}
        <div className="mazyoud-framed-image-box">
          {categoryImage ? (
            <img 
              src={categoryImage} 
              alt={cat.title || cat.name} 
              className="mazyoud-framed-cat-img"
              loading="lazy"
            />
          ) : (
            <div className="luxury-shimmer-box" style={{ width: '100%', height: '100%', minHeight: '260px' }} />
          )}
        </div>

        {/* Bottom: Découvrir CTA Button */}
        <div className="mazyoud-framed-cat-footer">
          <span className="mazyoud-framed-cta-btn">
            Découvrir la Collection <ArrowRight size={14} />
          </span>
        </div>
      </div>
    );
  });

  // Social & contact links
  const formatUrl = (url, defaultUrl) => {
    if (!url) return defaultUrl;
    const trimmed = String(url).trim();
    if (!trimmed) return defaultUrl;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('tel:') || trimmed.startsWith('mailto:')) {
      return trimmed;
    }
    return `https://${trimmed}`;
  };

  const instaUrl = formatUrl(settings?.instagramUrl || settings?.instagram, "https://www.instagram.com/pyjama_dz");
  const mapsUrl = "https://www.google.com/maps/place/%D8%A8%D9%8A%D8%AC%D8%A7%D9%85%D8%A7+%D8%AF%D9%8A%D8%B2%D8%A7%D8%AF+pyjama+dz%E2%80%AD/@36.1617248,1.3172613,15z/data=!4m10!1m2!2m1!1z2KjZitis2KfZhdinINiv2YrYstin2K8gcHlqYW1hIGR6!3m6!1s0x12840f0028274abd:0x2fafac4197a2004a!8m2!3d36.1617262!4d1.3300512!15sCiHYqNmK2KzYp9mF2Kcg2K_Zitiy2KfYryBweWphbWEgZHqSAQ5jbG90aGluZ19zdG9yZeABAA!16s%2Fg%2F11njwxbqt_?entry=ttu&g_ep=EgoyMDI2MDgxMS4wIKXMDSoASAFQAw%3D%3D";
  
  const getPhoneList = () => {
    if (Array.isArray(settings?.phoneOrders) && settings.phoneOrders.length > 0) {
      return settings.phoneOrders.map(p => String(p).trim()).filter(Boolean);
    }
    if (typeof settings?.phoneOrders === 'string' && settings.phoneOrders.trim()) {
      return settings.phoneOrders.split(/[-,\/]/).map(s => s.trim()).filter(Boolean);
    }
    if (settings?.whatsapp) {
      return [String(settings.whatsapp).trim()];
    }
    return ["0555123456"];
  };
  const phoneList = getPhoneList();
  const rawPhone = phoneList[0] || "0555123456";
  const phoneUrl = `tel:${rawPhone}`;

  const rawWaSource = settings?.whatsapp || (Array.isArray(settings?.phoneOrders) ? settings.phoneOrders[0] : (typeof settings?.phoneOrders === 'string' ? settings.phoneOrders : "0771335039"));
  const rawWa = String(rawWaSource).split(/[-,\/]/)[0].trim().replace(/\D/g, '');
  let waNumber = rawWa;
  if (waNumber.startsWith('00')) waNumber = waNumber.substring(2);
  else if (waNumber.startsWith('0')) waNumber = '213' + waNumber.substring(1);
  const waUrl = `https://wa.me/${waNumber}`;
  const fbUrl = formatUrl(settings?.facebookUrl || settings?.facebook, "https://www.facebook.com/pyjama.dz");
  const tiktokUrl = formatUrl(settings?.tiktokUrl || settings?.tiktok, "https://www.tiktok.com/@pyjama_dz");

  const totalCartCount = cartItems.reduce((sum, item) => sum + (item.qty || item.quantity || 1), 0);
  const storeNameDisplay = settings?.storeName || "PYJAMA DZ";

  const [wishlist, setWishlist] = useState(() => {
    try {
      const saved = localStorage.getItem('pyjama_customer_wishlist');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  const toggleWishlist = useCallback((product) => {
    if (!product || !product.id) return;
    setWishlist(prev => {
      const exists = prev.some(item => String(item.id) === String(product.id));
      let updated;
      if (exists) {
        updated = prev.filter(item => String(item.id) !== String(product.id));
        showToast('تمت إزالة المنتج من المفضلة 💔', 'info');
      } else {
        updated = [...prev, product];
        showToast('تمت إضافة المنتج إلى قائمة المفضلة ❤️', 'success');
      }
      try {
        localStorage.setItem('pyjama_customer_wishlist', JSON.stringify(updated));
      } catch (e) {}

      const ident = currentCustomer?.phone || currentCustomer?.email || currentCustomer?.id;
      if (ident) {
        saveCustomerWishlist(ident, updated);
      }
      return updated;
    });
  }, [currentCustomer]);

  // Load customer wishlist from Supabase on mount / customer change
  useEffect(() => {
    const ident = currentCustomer?.phone || currentCustomer?.email || currentCustomer?.id;
    if (ident) {
      fetchCustomerWishlist(ident).then(remoteList => {
        if (Array.isArray(remoteList) && remoteList.length > 0) {
          setWishlist(prev => {
            const map = new Map();
            prev.forEach(item => map.set(String(item.id), item));
            remoteList.forEach(item => map.set(String(item.id), item));
            const merged = Array.from(map.values());
            try { localStorage.setItem('pyjama_customer_wishlist', JSON.stringify(merged)); } catch(e){}
            return merged;
          });
        }
      });
    }
  }, [currentCustomer?.phone, currentCustomer?.email, currentCustomer?.id]);

  if (isAuthModalOpen) {
    return (
      <CustomerAccountPage
        onBackToStore={() => setIsAuthModalOpen(false)}
        onAuthSuccess={(cust) => {
          setCurrentCustomerState(cust);
          setIsAuthModalOpen(false);
          setIsCustomerDashboardOpen(true);
        }}
      />
    );
  }

  if (isCustomerDashboardOpen && currentCustomer) {
    return (
      <CustomerDashboardPage
        customer={currentCustomer}
        onCustomerUpdate={(updatedCust) => {
          setCurrentCustomerState(updatedCust);
          setCustomerSession(updatedCust);
        }}
        onBackToStore={() => setIsCustomerDashboardOpen(false)}
        onLogout={() => {
          if (currentCustomer?.isClerk && clerkSignOut) {
            clerkSignOut();
          }
          setCurrentCustomerState(null);
          setCustomerSession(null);
          setIsCustomerDashboardOpen(false);
        }}
        wishlist={wishlist}
        onToggleWishlist={toggleWishlist}
        onSelectProduct={(p) => setActiveDetailProduct(p)}
        onReorder={(oldOrder) => {
          showToast('🛒 تم تحميل طلبيتكِ السابقة إلى السلة بنجاح!', 'success');
          setIsCustomerDashboardOpen(false);
          setIsCartOpen(true);
        }}
      />
    );
  }

  return (
    <>
      <Helmet>
        <title>Pyjama DZ - متجر بيجامات الجزائر</title>
        <meta name="description" content="أفضل متجر لبيع البيجامات وملابس النوم الفاخرة والمريحة في الجزائر. أسعار تنافسية، توصيل سريع لجميع الولايات، والدفع عند الاستلام." />
      </Helmet>
      {/* Top Header + Category Bar Layer (Sticky Across Full Page Viewport) */}
      <div className="mazyoud-top-nav-wrapper">
        {/* Top Animated Free Delivery Announcement Marquee Ticker */}
        <div className="pyjama-free-shipping-ticker">
          <div className="pyjama-ticker-track">
            <span className="ticker-item is-ar" dir="rtl">
              <span>🚚</span>
              <strong>توصيل مجاني 100%</strong>
              <span>لجميع الولايات عند الطلب بـ</span>
              <strong>10000 دج</strong>
              <span>(مليون سنتيم) أو أكثر!</span>
              <span>✨🎁</span>
            </span>
            <span className="ticker-dot">✦</span>
            <span className="ticker-item is-fr" dir="ltr">
              <span>⚡</span>
              <strong>LIVRAISON GRATUITE</strong>
              <span>pour toute commande dès</span>
              <strong>10 000 DA</strong>
              <span>!</span>
              <span>🛍️</span>
            </span>
            <span className="ticker-dot">✦</span>
            <span className="ticker-item is-ar" dir="rtl">
              <span>🚚</span>
              <strong>توصيل مجاني 100%</strong>
              <span>لجميع الولايات عند الطلب بـ</span>
              <strong>10000 دج</strong>
              <span>(مليون سنتيم) أو أكثر!</span>
              <span>✨🎁</span>
            </span>
            <span className="ticker-dot">✦</span>
            <span className="ticker-item is-fr" dir="ltr">
              <span>⚡</span>
              <strong>LIVRAISON GRATUITE</strong>
              <span>pour toute commande dès</span>
              <strong>10 000 DA</strong>
              <span>!</span>
              <span>🛍️</span>
            </span>
            <span className="ticker-dot">✦</span>
          </div>
        </div>

        {/* Main Luxury Transparent/Glass Header */}
        <header className="mazyoud-header">
          {/* Mobile Header Controls (Left) */}
          <div className="mobile-header-left">
            <button 
              type="button" 
              className="mobile-icon-btn"
              onClick={() => {
                setMobileMenuTab('categories');
                setIsMobileMenuOpen(true);
              }}
              title="Menu"
            >
              <Menu size={22} />
            </button>
          </div>

          {/* Center: Brand Logo */}
          <div 
            className="mazyoud-brand" 
            onClick={() => {
              if (isCartOpen) closeCartDrawer();
              setIsMobileMenuOpen(false);
              setActivePage(null);
              setSelectedCategory('all');
              setSearchQuery('');
              setTempSearchQuery('');
              setActiveDetailProduct(null);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            style={{ cursor: 'pointer' }}
          >
            <img 
              src="/favicon.svg?v=4" 
              alt="Pyjama DZ" 
              style={{ width: '42px', height: '42px', borderRadius: '50%', objectFit: 'cover', border: '2px solid #FFFFFF', boxShadow: '0 2px 10px rgba(0,0,0,0.3)' }}
            />
            <span className="mazyoud-brand-text">{storeNameDisplay || 'PYJAMA DZ'}</span>
          </div>

          {/* Mobile Header Controls (Right) */}
          <div className="mobile-header-right">
            <button 
              type="button" 
              className="mobile-icon-btn"
              onClick={() => isCartOpen ? closeCartDrawer() : setIsCartOpen(true)}
              title="Panier"
            >
              <ShoppingCart size={20} />
              {totalCartCount > 0 && (
                <span className="mazyoud-cart-badge">{totalCartCount}</span>
              )}
            </button>
          </div>

          {/* Center: Glass Pill Search Box */}
          <form 
            className="mazyoud-search-wrapper" 
            onSubmit={(e) => { 
              e.preventDefault(); 
              executeSearch(); 
            }}
            style={{ position: 'relative' }}
          >
            <input 
              type="text"
              className="mazyoud-search-input"
              placeholder="Comment pouvons - nous vous aider ?"
              value={tempSearchQuery}
              onChange={(e) => setTempSearchQuery(e.target.value)}
              onFocus={() => setIsSearchFocused(true)}
              onBlur={() => setTimeout(() => setIsSearchFocused(false), 250)}
            />
            {tempSearchQuery && (
              <button 
                type="button" 
                className="mazyoud-search-clear-btn" 
                onClick={() => { setTempSearchQuery(''); setSearchQuery(''); setIsSearchFocused(false); }}
                style={{ position: 'absolute', right: '48px', color: '#94A3B8', background: 'none', border: 'none', cursor: 'pointer', zIndex: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', top: 0, padding: 0 }}
              >
                <X size={16} />
              </button>
            )}
            <button 
              type="submit" 
              className="mazyoud-search-icon-btn" 
              aria-label="Rechercher"
            >
              <Search size={20} />
            </button>

            {/* Top Search Autocomplete Card Popover */}
            {isSearchFocused && tempSearchQuery.trim().length > 0 && (
              <div className="search-autocomplete-card">
                {liveSearchResults.length === 0 ? (
                  <div style={{ padding: '16px', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                    عذراً، لم نجد أي منتج يطابق "{tempSearchQuery}"
                  </div>
                ) : (
                  <>
                    <div className="search-autocomplete-grid">
                      {liveSearchResults.slice(0, 6).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className="search-autocomplete-item"
                          onMouseDown={() => {
                            setActiveDetailProduct(item);
                            setIsSearchFocused(false);
                          }}
                        >
                          <img 
                            src={(item.images && item.images[0]) || item.image || '/favicon.svg'} 
                            alt={item.title} 
                            className="search-autocomplete-img" 
                          />
                          <div className="search-autocomplete-details">
                            <h4 className="search-autocomplete-title">{item.title}</h4>
                            <span className="search-autocomplete-price" style={{ direction: 'ltr' }}>
                              {formatPrice(item.price)} DA
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="search-all-results-btn"
                      onMouseDown={() => {
                        executeSearch();
                        setIsSearchFocused(false);
                      }}
                    >
                      🔍 إظهار جميع النتائج ({liveSearchResults.length}) / TOUS LES RÉSULTATS
                    </button>
                  </>
                )}
              </div>
            )}
          </form>

          {/* Right: Circle Glass Action Buttons */}
          <div className="mazyoud-actions">
            {/* Customer Account Button */}
            <button
              type="button"
              className="mazyoud-circle-btn"
              onClick={() => {
                if (currentCustomer) {
                  setIsCustomerDashboardOpen(true);
                } else {
                  setIsAuthModalOpen(true);
                }
              }}
              title={currentCustomer ? `حسابي (${currentCustomer.full_name})` : "تسجيل الدخول / حسابي"}
              style={{ position: 'relative' }}
            >
              <User size={22} color={currentCustomer ? "#BE123C" : "currentColor"} />
              {currentCustomer && (
                <span style={{ position: 'absolute', top: '2px', right: '2px', width: '8px', height: '8px', background: '#25D366', borderRadius: '50%', border: '2px solid white' }} />
              )}
            </button>
            {/* Reclamation / تقديم شكوى Button */}
            <button
              type="button"
              className="mazyoud-circle-btn"
              onClick={() => setIsReclamationOpen(true)}
              title="تقديم شكوى أو اقتراح / Réclamation"
              style={{ position: 'relative' }}
            >
              <span style={{ fontSize: '1.15rem', lineHeight: 1 }}>📢</span>
            </button>


            {/* Shopping Cart Button */}
            <button 
              type="button"
              className="mazyoud-circle-btn"
              onClick={() => isCartOpen ? closeCartDrawer() : setIsCartOpen(true)}
              title="Panier / السلة"
            >
              <ShoppingCart size={22} />
              {totalCartCount > 0 && (
                <span className="mazyoud-cart-badge">{totalCartCount}</span>
              )}
            </button>

            {/* WhatsApp Quick Order Button */}
            <a 
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mazyoud-circle-btn mazyoud-whatsapp-btn"
              title="WhatsApp"
              style={{ textDecoration: 'none' }}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                <path d="M12.012 2c-5.506 0-9.989 4.478-9.99 9.984a9.96 9.96 0 0 0 1.333 4.982L2 22l5.233-1.372a9.948 9.948 0 0 0 4.777 1.217h.005c5.505 0 9.989-4.478 9.99-9.984A9.974 9.974 0 0 0 12.012 2zm5.727 14.126c-.304.857-1.47 1.57-2.029 1.631-.56.06-1.12.083-4.256-1.22-3.136-1.303-5.132-4.502-5.289-4.71-.157-.209-1.282-1.709-1.282-3.262 0-1.554.811-2.317 1.101-2.617.29-.3.633-.375.845-.375.213 0 .426.002.612.011.196.01.46-.073.719.553.266.641.91 2.223.988 2.385.079.162.132.35.025.564-.107.214-.162.348-.321.533-.159.186-.334.412-.477.553-.159.157-.326.329-.142.646.184.318.82 1.353 1.758 2.193.937.84 1.728 1.103 2.106 1.293.379.19.601.157.822-.1.22-.257.939-1.092 1.192-1.467.254-.376.508-.314.857-.183.349.131 2.22 1.05 2.599 1.24.38.19.633.284.724.444.092.16.092.923-.212 1.78z" />
              </svg>
            </a>

            {/* Telephone Button */}
            <a 
              href={phoneUrl}
              className="mazyoud-circle-btn mazyoud-phone-btn"
              title="Téléphone / الهاتف"
              style={{ textDecoration: 'none' }}
            >
              <PhoneCall size={20} />
            </a>

            {/* Instagram Button */}
            <a 
              href={instaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mazyoud-circle-btn mazyoud-insta-btn"
              title="Instagram"
              style={{ textDecoration: 'none' }}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect>
                <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path>
                <line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line>
              </svg>
            </a>

            {/* Google Map Button */}
            <a 
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mazyoud-circle-btn mazyoud-map-btn"
              title="Google Maps"
              style={{ textDecoration: 'none' }}
            >
              <MapPin size={20} />
            </a>
          </div>
        </header>
      </div>

      <div className="storefront-wrapper animate-fade-up">
        {/* 1. AUTUMN WARM HERO BANNER */}
        <section className={`mazyoud-hero-container ${(selectedCategory !== 'all' || searchQuery.trim() || activeDetailProduct || activePage) ? 'category-page-mode' : ''}`}>
          {(selectedCategory === 'all' && !searchQuery.trim() && !activeDetailProduct && !activePage) && <div className="mazyoud-hero-overlay"></div>}

          {/* Hero Brand Content */}
          {(selectedCategory === 'all' && !searchQuery.trim() && !activeDetailProduct && !activePage) && (
            <div className="mazyoud-hero-content" dir="rtl">
              <span className="hero-season-badge">🍂 تشكيلة خريف 2026 الحصرية</span>
              <h1 className="hero-main-title">دفء الخريف.. بلمسة ناعمة</h1>
              <p className="hero-main-subtitle">أجمل الموديلات الخريفية الفاخرة لمنزلكِ</p>
              <button 
                type="button" 
                className="hero-cta-btn"
                onClick={() => {
                  setActivePage('shop');
                  setSelectedCategory('all');
                  setVisibleProductCount(12);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <span>تسوقي الآن</span>
                <span className="hero-cta-arrow">←</span>
              </button>
            </div>
          )}
        </section>



        {activeDetailProduct ? (
          <ProductDetailPage 
            product={activeDetailProduct} 
            products={effectiveProducts}
            categoriesList={categoriesList}
            isHotSale={Boolean(
              selectedCategory === 'hot_sale' || 
              selectedCategory === 'hot' || 
              (Array.isArray(computedHotSaleIds) && computedHotSaleIds.includes(activeDetailProduct?.id)) ||
              activeDetailProduct?.isHotSale || 
              activeDetailProduct?.is_hot_sale || 
              activeDetailProduct?.hot_sale ||
              (typeof activeDetailProduct?.badge === 'string' && /hot\s*sale|top\s*vente|الأكثر\s*مبيع/i.test(activeDetailProduct.badge)) ||
              activeDetailProduct?.category === 'hot_sale' ||
              activeDetailProduct?.category === 'hot'
            )}
            onBack={() => {
              flushAbandonedOrderRef.current?.(false, true);
              if (productBackPushedRef.current && window.history.state?.pyjama_modal === 'product') {
                productBackPushedRef.current = false;
                window.history.back();
              }
              setActiveDetailProduct(null);
              const restoreY = savedCatalogScrollPosRef.current || 0;
              setTimeout(() => {
                window.scrollTo({ top: restoreY, behavior: 'instant' });
                setTimeout(() => {
                  window.scrollTo({ top: restoreY, behavior: 'instant' });
                }, 60);
              }, 30);
            }} 
            onAddToCart={handleAddToCart}
            expressOrderProps={{
              clientName,
              setClientName,
              phone,
              setPhone,
              wilaya,
              setWilaya,
              commune,
              setCommune,
              availableCommunes,
              deliveryCompany,
              setDeliveryCompany,
              deliveryMode,
              setDeliveryMode,
              selectedOffice,
              setSelectedOffice,
              availableOfficesForWilaya,
              onUserInteract: markFormInteracted,
              onPdpContextChange: handlePdpContextChange
            }}
            onSubmitDirectOrder={submitOrderWithItems}
            onCategorySelect={(catId) => {
              setSelectedCategory(catId);
              setCategoryOrigin('shop');
              setActivePage('shop');
              setSearchQuery('');
              setTempSearchQuery('');
              setActiveDetailProduct(null);
              setVisibleProductCount(12);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        ) : activePage === 'about' ? (
          <div className="luxury-about-page animate-fade-in" style={{ background: '#F8FAFC', paddingBottom: '60px', direction: 'rtl' }}>
            {/* Hero Header */}
            <div style={{ background: '#FFFFFF', borderBottom: '1px solid #E2E8F0', padding: '60px 20px 40px', textAlign: 'center', position: 'relative' }}>
              <div style={{ maxWidth: '800px', margin: '0 auto' }}>
                <button 
                  onClick={() => { setActivePage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#F1F5F9', border: '1px solid #CBD5E1', color: '#334155', padding: '10px 24px', borderRadius: '9999px', fontSize: '0.92rem', fontWeight: 800, cursor: 'pointer', marginTop: '10px', marginBottom: '24px', transition: 'all 0.2s', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}
                >
                  ← العودة للمتجر (Retour à la boutique)
                </button>
                <h1 style={{ fontSize: '2.2rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: '0 0 12px 0', letterSpacing: '-0.5px' }}>
                  À propos de nous — من نحن
                </h1>
                <p style={{ fontSize: '1.05rem', color: '#E11D48', fontWeight: 800, margin: 0, lineHeight: 1.6 }}>
                  {storeNameDisplay} — عنوان الأناقة والرفاهية المطلقة في ملابس النوم بالجزائر
                </p>
              </div>
            </div>

            {/* Main Story Container */}
            <div style={{ maxWidth: '1000px', margin: '30px auto 0', padding: '0 20px' }}>
              {/* Brand Philosophy */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '36px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '24px' }}>
                <h2 style={{ fontSize: '1.4rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>✨</span> قصة العلامة التجارية ورؤيتنا (Notre Histoire & Vision)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: '0 0 16px 0' }}>
                  تأسست علامة <strong>{storeNameDisplay}</strong> لتقدم تجربة استثنائية تعيد تعريف الجمال والأنوثة في أوقات الراحة والاسترخاء. نحن نؤمن بأن الأناقة والجمال لا يقتصران على الخروج فقط، بل يبدءان من لحظاتكِ الخاصة في المنزل.
                </p>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: 0 }}>
                  نختار كل قطعة في تشكيلاتنا بحس رفيع وعناية فائقة لنضمن لكِ مظهراً مفعماً بالأنوثة، الرقي، والشعور بالتميز والرفاهية التامة.
                </p>
              </div>

              {/* Call To Action */}
              <div style={{ background: 'linear-gradient(135deg, #FFF5F7 0%, #FFE4E6 100%)', border: '1px solid #FECDD3', padding: '32px 24px', borderRadius: '24px', textAlign: 'center', boxShadow: '0 8px 24px rgba(225, 29, 72, 0.08)' }}>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: '0 0 10px 0' }}>استكشفي أحدث التشكيلات الفاخرة الآن</h3>
                <p style={{ fontSize: '0.95rem', color: '#9F1239', fontWeight: 700, margin: '0 0 20px 0' }}>انضمي لأكثر من 5000 زبونة اخترن الأناقة والتميز معنا</p>
                <button 
                  onClick={() => { setActivePage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  style={{ background: 'linear-gradient(135deg, #800020, #E11D48)', color: '#FFFFFF', border: 'none', padding: '14px 36px', borderRadius: '12px', fontSize: '1rem', fontWeight: 900, cursor: 'pointer', boxShadow: '0 8px 20px rgba(128, 0, 32, 0.25)' }}
                >
                  تصفح التشكيلة الكاملة 🛍️
                </button>
              </div>
            </div>
          </div>
        ) : activePage === 'privacy' ? (
          <div className="luxury-privacy-page animate-fade-in" style={{ background: '#F8FAFC', paddingBottom: '60px', direction: 'rtl' }}>
            {/* Hero Header */}
            <div style={{ background: '#FFFFFF', borderBottom: '1px solid #E2E8F0', padding: '60px 20px 40px', textAlign: 'center', position: 'relative' }}>
              <div style={{ maxWidth: '800px', margin: '0 auto' }}>
                <button 
                  onClick={() => { setActivePage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#F1F5F9', border: '1px solid #CBD5E1', color: '#334155', padding: '10px 24px', borderRadius: '9999px', fontSize: '0.92rem', fontWeight: 800, cursor: 'pointer', marginTop: '10px', marginBottom: '24px', transition: 'all 0.2s', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}
                >
                  ← العودة للمتجر (Retour à la boutique)
                </button>
                <h1 style={{ fontSize: '2.2rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: '0 0 12px 0', letterSpacing: '-0.5px' }}>
                  Politique de confidentialité — سياسة الخصوصية 🔒
                </h1>
                <p style={{ fontSize: '1.05rem', color: '#E11D48', fontWeight: 800, margin: 0, lineHeight: 1.6 }}>
                  حماية بياناتكم الشخصية هي أولويتنا المطلقة في متجر {storeNameDisplay}
                </p>
              </div>
            </div>

            {/* Main Content Container */}
            <div style={{ maxWidth: '1000px', margin: '30px auto 0', padding: '0 20px' }}>
              {/* Section 1 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>🔒</span> 1. التزامنا بحماية خصوصيتكم (Notre Engagement)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: 0 }}>
                  نحن في متجر <strong>{storeNameDisplay}</strong> نضع ثقة زبائننا في أعلى قائمة أولوياتنا. تهدف سياسة الخصوصية هذه إلى توضيح الشفافية التامة حول كيفية جمع، استخدام، وحماية معلوماتكم الشخصية عند التسوق والطلب عبر موقعنا الإلكتروني، وذلك وفقاً لأعلى معايير الأمان والقوانين المعمول بها.
                </p>
              </div>

              {/* Section 2 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>📋</span> 2. البيانات التي نقوم بجمعها (Données Collectées)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, marginBottom: '12px' }}>
                  عند تقديم طلب شحن عبر موقعنا، نقوم بجمع البيانات الضرورية فقط لضمان وصول طلبكم بدقة وسرعة:
                </p>
                <ul style={{ paddingRight: '20px', color: '#334155', fontSize: '1rem', lineHeight: 1.8, margin: 0 }}>
                  <li style={{ marginBottom: '8px' }}><strong>الاسم واللقب:</strong> لتسجيل الطلبية وتأكيد هوية المستلم عند التسليم.</li>
                  <li style={{ marginBottom: '8px' }}><strong>رقم الهاتف:</strong> للتواصل معكم عبر رسائل الواتساب (WhatsApp) أو هاتفياً لتأكيد الطلب ولاتصال موظف التوصيل عند الوصول.</li>
                  <li style={{ marginBottom: '8px' }}><strong>العنوان والولاية والبلدية:</strong> لضمان توجيه الشحنة مباشرة إلى منزلكِ أو مكتب التوصيل في جميع الولايات الـ 58.</li>
                  <li><strong>تفاصيل الطلبية:</strong> المنتجات المختارة، المقاسات، والكميات المطلوبة.</li>
                </ul>
              </div>

              {/* Section 3 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>🎯</span> 3. كيفية استخدام واستغلال البيانات (Utilisation des Données)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, marginBottom: '12px' }}>
                  تُستخدم كافة البيانات التي يتم جمعها فقط وحصرياً للأغراض التشغيلية التالية:
                </p>
                <ul style={{ paddingRight: '20px', color: '#334155', fontSize: '1rem', lineHeight: 1.8, margin: 0 }}>
                  <li style={{ marginBottom: '8px' }}>تأكيد الطلبيات عبر رسائل الواتساب (WhatsApp) أو الاتصال الهاتفي قبل الشحن.</li>
                  <li style={{ marginBottom: '8px' }}>تنسيق عملية التوصيل مع شركائنا المعتمدين في الشحن واللوجستيات عبر الـ 58 ولاية.</li>
                  <li style={{ marginBottom: '8px' }}>تقديم الدعم الفني وتلقي الاستفسارات عبر الواتساب والمكالمات الهاتفية.</li>
                  <li>متابعة حالة الطلب والتعامل مع أي طلبات إرجاع أو استبدال بمرونة تامة.</li>
                </ul>
              </div>

              {/* Section 4 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>💰</span> 4. الدفع عند الاستلام والأمان المالي (Paiement 100% Sécurisé)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: 0 }}>
                  نودّ طمأنة جميع زبائننا بأن موقعنا <strong>لا يطلب ولا يخزن أي معلومات بنكية أو أرقام بطاقات ائتمانية</strong>. جميع عمليات الدفع في متجرنا تتم بنسبة 100% عن طريق <strong>الدفع نقداً يداً بيد عند استلامكِ للطلبية ومعاينتها (Paiement à la livraison)</strong>.
                </p>
              </div>

              {/* Section 5 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>🛡️</span> 5. عدم بيع أو مشاركة البيانات (Non-Divulgation)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: 0 }}>
                  نحن نلتزم بشكل قاطع <strong>بعدم بيع، كراء، أو مشاركة بياناتكم الشخصية مع أي أطراف ثالثة أو شركات إعلانية</strong>. يتم نقل تفاصيل العنوان ورقم الهاتف فقط لمؤسسة التوصيل الرسمية المكلفة بإيصال طردكم، وذلك لغرض التوصيل فقط.
                </p>
              </div>

              {/* Section 6 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '24px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>✏️</span> 6. حقوقكم وتعديل البيانات (Vos Droits)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: 0 }}>
                  يمكنكم في أي وقت طلب تعديل أو حذف بياناتكم أو إلغاء الطلبية قبل شحنها من خلال التواصل المباشر مع فريق خدمة الزبائن عبر الواتساب أو الهاتف.
                </p>
              </div>

              {/* Call To Action */}
              <div style={{ background: 'linear-gradient(135deg, #FFF5F7 0%, #FFE4E6 100%)', border: '1px solid #FECDD3', padding: '32px 24px', borderRadius: '24px', textAlign: 'center', boxShadow: '0 8px 24px rgba(225, 29, 72, 0.08)' }}>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: '0 0 10px 0' }}>تسوقي بكل أمان واطمئنان معنا</h3>
                <p style={{ fontSize: '0.95rem', color: '#9F1239', fontWeight: 700, margin: '0 0 20px 0' }}>نضمن لكِ تجربة تسوق آمنة وخاصة 100%</p>
                <button 
                  onClick={() => { setActivePage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  style={{ background: 'linear-gradient(135deg, #800020, #E11D48)', color: '#FFFFFF', border: 'none', padding: '14px 36px', borderRadius: '12px', fontSize: '1rem', fontWeight: 900, cursor: 'pointer', boxShadow: '0 8px 20px rgba(128, 0, 32, 0.25)' }}
                >
                  العودة للمتجر والاستكشاف 🛍️
                </button>
              </div>
            </div>
          </div>
        ) : activePage === 'terms' ? (
          <div className="luxury-terms-page animate-fade-in" style={{ background: '#F8FAFC', paddingBottom: '60px', direction: 'rtl' }}>
            {/* Hero Header */}
            <div style={{ background: '#FFFFFF', borderBottom: '1px solid #E2E8F0', padding: '60px 20px 40px', textAlign: 'center', position: 'relative' }}>
              <div style={{ maxWidth: '800px', margin: '0 auto' }}>
                <button 
                  onClick={() => { setActivePage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#F1F5F9', border: '1px solid #CBD5E1', color: '#334155', padding: '10px 24px', borderRadius: '9999px', fontSize: '0.92rem', fontWeight: 800, cursor: 'pointer', marginTop: '10px', marginBottom: '24px', transition: 'all 0.2s', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}
                >
                  ← العودة للمتجر (Retour à la boutique)
                </button>
                <h1 style={{ fontSize: '2.2rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: '0 0 12px 0', letterSpacing: '-0.5px' }}>
                  Termes & Conditions — الشروط والأحكام العامة 📜
                </h1>
                <p style={{ fontSize: '1.05rem', color: '#E11D48', fontWeight: 800, margin: 0, lineHeight: 1.6 }}>
                  الشروط والأحكام العامة للبيع والتصفح في متجر {storeNameDisplay}
                </p>
              </div>
            </div>

            {/* Main Content Container */}
            <div style={{ maxWidth: '1000px', margin: '30px auto 0', padding: '0 20px' }}>
              {/* Section 1 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>📜</span> 1. الأحكام العامة (Conditions Générales)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: 0 }}>
                  مرحباً بكم في متجر <strong>{storeNameDisplay}</strong>. تُنظم هذه الشروط والأحكام كافة المعاملات، الطلبيات، وتصفح موقعنا الإلكتروني. يُعتبر تأكيدكِ لأي طلب عبر المتجر موافقة كاملة وصريحة منكِ على كافة الشروط والسياسات المذكورة في هذه الصفحة.
                </p>
              </div>

              {/* Section 2 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>🛍️</span> 2. الطلبيات وتأكيد الشحن (Commandes & Confirmation)
                </h2>
                <ul style={{ paddingRight: '20px', color: '#334155', fontSize: '1rem', lineHeight: 1.8, margin: 0 }}>
                  <li style={{ marginBottom: '8px' }}><strong>تأكيد الطلب:</strong> يتم تأكيد جميع الطلبيات عن طريق التواصل معكم عبر <strong>رسائل الواتساب (WhatsApp)</strong> أو الاتصال الهاتفي المباشر قبل الشحن.</li>
                  <li style={{ marginBottom: '8px' }}><strong>دقة المعلومات:</strong> يُرجى تزويدنا بمعلومات صحيحة (الاسم، رقم الهاتف، والولاية/البلدية) لضمان عدم تأخر أو إلغاء الشحنة.</li>
                  <li><strong>حق التعديل والإلغاء:</strong> يمكنكم تعديل المقاسات، الألوان، أو إلغاء الطلبية مجاناً طالما لم يتم تسليمها لمؤسسة التوصيل.</li>
                </ul>
              </div>

              {/* Section 3 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>💵</span> 3. الأسعار وطريقة الدفع (Prix & Paiement à la Livraison)
                </h2>
                <ul style={{ paddingRight: '20px', color: '#334155', fontSize: '1rem', lineHeight: 1.8, margin: 0 }}>
                  <li style={{ marginBottom: '8px' }}>جميع الأسعار المعروضة في المتجر مبيّنة بـ <strong>الدينار الجزائري (DZD)</strong> وتتضمن الرسوم.</li>
                  <li style={{ marginBottom: '8px' }}>الدفع يتم بنسبة 100% عن طريق <strong>الدفع نقداً عند الاستلام (Cash on Delivery)</strong> فور وصول الطرد إليكم.</li>
                  <li>تكلفة التوصيل تُحسب وتُوضح بوضوح قبل تأكيد الطلبية حسب الولاية ونوع التوصيل (منزل أو مكتب).</li>
                </ul>
              </div>

              {/* Section 4 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>🚚</span> 4. الشحن والتوصيل لـ 58 ولاية (Livraison 58 Wilayas)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: '0 0 10px 0' }}>
                  نحن نوفر خدمة التوصيل السريع لكافة الولايات الـ 58 في الجزائر:
                </p>
                <ul style={{ paddingRight: '20px', color: '#334155', fontSize: '1rem', lineHeight: 1.8, margin: 0 }}>
                  <li style={{ marginBottom: '8px' }}><strong>آجال التوصيل:</strong> تتراوح مدة الشحن بين 24 إلى 72 ساعة كأقصى حد حسب الولاية المختارة.</li>
                  <li><strong>التنسيق:</strong> سيتصل بكم موظف التوصيل عبر الهاتف لتحديد الموعد المحدد لاستلام طردكم.</li>
                </ul>
              </div>

              {/* Section 5 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>🔍</span> 5. سياسة الإرجاع، الاستبدال واسترداد الأموال (Remboursement & Échange)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: 0 }}>
                  نحن نضمن لزبائننا <strong>حق فتح ومعاينة الطرد قبل الدفع</strong>. كما نوفر إمكانية <strong>استبدال المنتج أو استرجاع المبلغ كاملاً (Remboursement)</strong> خلال مدة أقصاها <strong>4 أيام</strong> من تاريخ الاستلام، مع تحمّل الزبون لمصاريف التوصيل (Frais de livraison). لمعالجة أي طلب، يرجى التواصل مباشرة مع خدمة الزبائن عبر الواتساب.
                </p>
              </div>

              {/* Section 6 */}
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0', marginBottom: '24px' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span>💬</span> 6. خدمة الزبائن والتواصل (Service Client)
                </h2>
                <p style={{ fontSize: '1.02rem', color: '#334155', lineHeight: 1.8, margin: 0 }}>
                  فريق خدمة الزبائن في متجر <strong>{storeNameDisplay}</strong> متواجد لخدمتكم 7/7 أيام عبر الواتساب والمكالمات الهاتفية للإجابة عن كل استفساراتكم وضمان أفضل تجربة تسوق.
                </p>
              </div>

              {/* Call To Action */}
              <div style={{ background: 'linear-gradient(135deg, #FFF5F7 0%, #FFE4E6 100%)', border: '1px solid #FECDD3', padding: '32px 24px', borderRadius: '24px', textAlign: 'center', boxShadow: '0 8px 24px rgba(225, 29, 72, 0.08)' }}>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: '0 0 10px 0' }}>نتمنى لكم تجربة تسوق ممتعة وراقية</h3>
                <p style={{ fontSize: '0.95rem', color: '#9F1239', fontWeight: 700, margin: '0 0 20px 0' }}>شكراً لثقتكم واختياركم لـ {storeNameDisplay}</p>
                <button 
                  onClick={() => { setActivePage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  style={{ background: 'linear-gradient(135deg, #800020, #E11D48)', color: '#FFFFFF', border: 'none', padding: '14px 36px', borderRadius: '12px', fontSize: '1rem', fontWeight: 900, cursor: 'pointer', boxShadow: '0 8px 20px rgba(128, 0, 32, 0.25)' }}
                >
                  العودة للمتجر والاستكشاف 🛍️
                </button>
              </div>
            </div>
          </div>
        ) : activePage === 'tariffs' ? (
          <div className="luxury-tariffs-page animate-fade-in" style={{ background: '#F8FAFC', paddingBottom: '60px', direction: 'rtl' }}>
            {/* Hero Header */}
            <div style={{ background: '#FFFFFF', borderBottom: '1px solid #E2E8F0', padding: '50px 20px 35px', textAlign: 'center', position: 'relative' }}>
              <div style={{ maxWidth: '900px', margin: '0 auto' }}>
                <button 
                  onClick={() => { setActivePage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#F1F5F9', border: '1px solid #CBD5E1', color: '#334155', padding: '10px 24px', borderRadius: '9999px', fontSize: '0.92rem', fontWeight: 800, cursor: 'pointer', marginTop: '10px', marginBottom: '20px', transition: 'all 0.2s', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}
                >
                  ← العودة للمتجر (Retour à la boutique)
                </button>
                <h1 style={{ fontSize: '2.2rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: '0 0 10px 0', letterSpacing: '-0.5px' }}>
                  Tarifs de livraison — أسعار التوصيل لـ 58 ولاية 🚚
                </h1>
                <p style={{ fontSize: '1.05rem', color: '#E11D48', fontWeight: 800, margin: 0, lineHeight: 1.6 }}>
                  أسعار رسمية محدثة ومضبوطة لجميع الولايات الجزائرية (Yalidine & ZR Express)
                </p>
              </div>
            </div>

            {/* Main Content Container */}
            <div style={{ maxWidth: '1000px', margin: '30px auto 0', padding: '0 20px' }}>
              <div style={{ background: '#FFFFFF', borderRadius: '24px', padding: '32px 28px', boxShadow: '0 10px 30px rgba(0,0,0,0.04)', border: '1px solid #E2E8F0' }}>
                <DeliveryTariffsPageContent />
              </div>

              {/* Call To Action */}
              <div style={{ background: 'linear-gradient(135deg, #FFF5F7 0%, #FFE4E6 100%)', border: '1px solid #FECDD3', padding: '32px 24px', borderRadius: '24px', textAlign: 'center', boxShadow: '0 8px 24px rgba(225, 29, 72, 0.08)', marginTop: '24px' }}>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: '0 0 10px 0' }}>توصيل سريع لـ 58 ولاية مع خدمة الدفع عند الاستلام</h3>
                <p style={{ fontSize: '0.95rem', color: '#9F1239', fontWeight: 700, margin: '0 0 20px 0' }}>مع إمكانية فتح الطرد وفحص المنتجات قبل الدفع</p>
                <button 
                  onClick={() => { setActivePage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  style={{ background: 'linear-gradient(135deg, #800020, #E11D48)', color: '#FFFFFF', border: 'none', padding: '14px 36px', borderRadius: '12px', fontSize: '1rem', fontWeight: 900, cursor: 'pointer', boxShadow: '0 8px 20px rgba(128, 0, 32, 0.25)' }}
                >
                  العودة للمتجر والاستكشاف 🛍️
                </button>
              </div>
            </div>
          </div>
        ) : (activePage === 'shop' || (selectedCategory && selectedCategory !== 'all' && !searchQuery.trim())) ? (
          <div className="stitch-shop-catalog-page animate-fade-in" dir="rtl">
            {/* Top Navigation & Breadcrumb with Contextual Return Buttons */}
            <div className="stitch-catalog-nav-header">
              <div className="stitch-catalog-nav-container">
                <span className="stitch-breadcrumb-text">
                  الرئيسية / <strong>المتجر والتشكيلات</strong> {selectedCategory !== 'all' && ` / ${categoriesList.find(c => c.id === selectedCategory)?.name || categoriesList.find(c => c.id === selectedCategory)?.title || selectedCategory}`}
                </span>

                <div className="stitch-catalog-nav-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', direction: 'ltr' }}>
                  {selectedCategory === 'all' ? (
                    <button 
                      type="button"
                      onClick={() => { setActivePage(null); setSelectedCategory('all'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                      className="stitch-back-home-btn"
                    >
                      ← العودة للرئيسية (Accueil)
                    </button>
                  ) : (
                    <>
                      <button 
                        type="button"
                        onClick={() => { 
                          setActivePage(null); 
                          setSelectedCategory('all'); 
                          setSearchQuery(''); 
                          const restoreHomeY = savedHomeScrollPosRef.current || 0;
                          setTimeout(() => {
                            window.scrollTo({ top: restoreHomeY, behavior: 'instant' });
                            setTimeout(() => {
                              window.scrollTo({ top: restoreHomeY, behavior: 'instant' });
                            }, 60);
                          }, 30);
                        }}
                        className="stitch-back-home-btn"
                        style={{ background: '#800020', color: '#FFFFFF', borderColor: '#800020' }}
                      >
                        ← العودة للرئيسية (Accueil)
                      </button>
                      <button 
                        type="button"
                        onClick={() => { setSelectedCategory('all'); setCategoryOrigin('shop'); setActivePage('shop'); setSearchQuery(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                        className="stitch-back-home-btn"
                        style={{ background: '#FFF1F2', color: '#800020', borderColor: '#FECDD3' }}
                      >
                        تصفح كافة الأقسام 🏷️
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="stitch-catalog-content-container">
              {/* 1. TOP SECTION: الأقسام والتشكيلات (3-Column Square Grid) - ONLY SHOWN WHEN selectedCategory === 'all' */}
              {selectedCategory === 'all' && (
                <section className="stitch-categories-section">
                  <div className="stitch-section-title-row">
                    <h2 className="stitch-section-title">الأقسام والتشكيلات</h2>
                  </div>

                  <div className="stitch-cat-grid-3col">
                    {/* Real Categories from Admin / Database (Only those with products) */}
                    {visibleCategoriesList.filter(cat => cat && cat.id !== 'all').length > 0 ? (
                      visibleCategoriesList
                        .filter(cat => cat && cat.id !== 'all')
                        .map((cat) => {
                          const catTitle = cat.name || cat.title || 'قسم';
                          const isCustomImg = (val) =>
                            typeof val === 'string' &&
                            val.trim() !== '' &&
                            !val.includes('images.unsplash.com') &&
                            !val.trim().startsWith('/categories/');
                          let catImg = isCustomImg(cat.image)
                            ? cat.image.trim()
                            : (isCustomImg(cat.thumbnail) ? cat.thumbnail.trim() : '');
                          if (!catImg) {
                            const catProds = getProductsForCategory(cat);
                            for (const prod of catProds) {
                              if (!prod) continue;
                              if (Array.isArray(prod.images) && prod.images[0]) { catImg = prod.images[0]; break; }
                              if (typeof prod.image === 'string' && prod.image.trim()) { catImg = prod.image.trim(); break; }
                              if (Array.isArray(prod.colorVariants)) {
                                const cvWithImg = prod.colorVariants.find(cv => cv?.image);
                                if (cvWithImg?.image) { catImg = cvWithImg.image; break; }
                              }
                            }
                          }

                          return (
                            <div 
                              key={cat.id} 
                              className="stitch-cat-card"
                              onClick={() => { 
                                setSelectedCategory(cat.id); 
                                setCategoryOrigin('shop');
                                setVisibleProductCount(12); 
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                            >
                              <div className="stitch-cat-img-box">
                                {catImg ? (
                                  <img 
                                    src={catImg} 
                                    alt={catTitle} 
                                    className="stitch-cat-img" 
                                    loading="lazy" 
                                  />
                                ) : (
                                  <div className="luxury-shimmer-box" style={{ width: '100%', height: '100%', minHeight: '100px' }} />
                                )}
                              </div>
                              <span className="stitch-cat-label">{catTitle}</span>
                            </div>
                          );
                        })
                    ) : (
                      filteredProducts.length === 0 ? null : [1, 2, 3].map(k => (
                        <div key={k} className="stitch-cat-card" style={{ opacity: 0.7 }}>
                          <div className="stitch-cat-img-box">
                            <div className="luxury-shimmer-box" style={{ minHeight: '100px' }} />
                          </div>
                          <span className="stitch-cat-label">
                            <div className="luxury-shimmer-bar" style={{ width: '60px', height: '14px', margin: '4px auto' }} />
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              )}


              {/* 3. PRODUCTS SECTION */}
              <section id="stitch-products-view" className="stitch-products-section">
                {selectedCategory === 'all' ? (
                  <div className="stitch-section-title-row">
                    <div>
                      <h2 className="stitch-section-title">جميع الموديلات الحصرية</h2>
                      <span className="stitch-product-count-badge">
                        {filteredProducts.length > 0 
                          ? `عرض ${Math.min(visibleProductCount, filteredProducts.length)} من أصل ${filteredProducts.length} موديل`
                          : '0 موديل متاح'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="stitch-section-title-row">
                    <div>
                      <h2 className="stitch-section-title">
                        {categoriesList.find(c => c && (c.id === selectedCategory || (c.title && c.title.toLowerCase().trim() === selectedCategory.toLowerCase().trim())))?.title || selectedCategory}
                      </h2>
                      <span className="stitch-product-count-badge">
                        {filteredProducts.length > 0 
                          ? `عرض ${Math.min(visibleProductCount, filteredProducts.length)} من أصل ${filteredProducts.length} موديل`
                          : '0 موديل متاح'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Products Grid (2 columns on mobile, 3-4 on PC) */}
                {filteredProducts.length > 0 ? (
                  <main className="products-grid">
                    {filteredProducts.slice(0, visibleProductCount).map(product => {
                      const isProductHotSale = Boolean(
                        selectedCategory === 'hot_sale' || 
                        selectedCategory === 'hot' || 
                        (Array.isArray(computedHotSaleIds) && computedHotSaleIds.includes(product.id)) ||
                        product?.isHotSale || 
                        product?.is_hot_sale || 
                        product?.hot_sale ||
                        (typeof product?.badge === 'string' && /hot\s*sale|top\s*vente|الأكثر\s*مبيع/i.test(product.badge)) ||
                        product?.category === 'hot_sale' ||
                        product?.category === 'hot'
                      );
                      return (
                        <ProductCardItem 
                          key={product.id} 
                          product={product} 
                          categoriesList={categoriesList}
                          wishlist={wishlist}
                          onToggleWishlist={toggleWishlist}
                          isHotSale={isProductHotSale}
                          onSelect={(p) => {
                            setActiveDetailProduct(p);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }} 
                          onCategorySelect={(catId) => {
                            setSelectedCategory(catId);
                            setCategoryOrigin('shop');
                            setVisibleProductCount(12);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        />
                      );
                    })}
                  </main>
                ) : !isStoreReady ? (
                  <div className="products-grid">
                    {[1, 2, 3, 4].map(k => (
                      <div key={k} className="luxury-product-card" style={{ opacity: 0.6, pointerEvents: 'none' }}>
                        <div className="luxury-shimmer-box" style={{ height: '240px', borderRadius: '16px' }} />
                        <div className="luxury-shimmer-bar" style={{ width: '80%', height: '16px', margin: '12px auto 6px auto' }} />
                        <div className="luxury-shimmer-bar" style={{ width: '50%', height: '14px', margin: '0 auto' }} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="stitch-empty-category-card">
                    <span style={{ fontSize: '3rem', display: 'block', marginBottom: '12px' }}>📭</span>
                    <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#334155', margin: '0 0 8px' }}>لا توجد منتجات في هذا القسم حالياً</h3>
                    <p style={{ fontSize: '0.95rem', color: '#64748B', margin: '0 0 18px' }}>يمكنك تصفح بقية الأقسام أو العودة لعرض كل الموديلات</p>
                    <button
                      type="button"
                      onClick={() => { setSelectedCategory('all'); setCategoryOrigin('shop'); setVisibleProductCount(12); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                      className="stitch-empty-reset-btn"
                    >
                      تصفح كافة الأقسام
                    </button>
                  </div>
                )}

                {/* Incremental Loading / Lazy Load Progress Bar & Button */}
                {filteredProducts.length > 0 && (
                  <div className="stitch-lazy-load-wrapper">
                    <div className="stitch-progress-info">
                      <span>تم تحميل {Math.min(visibleProductCount, filteredProducts.length)} من أصل {filteredProducts.length} منتج</span>
                      <div className="stitch-progress-bar-track">
                        <div 
                          className="stitch-progress-bar-fill" 
                          style={{ width: `${Math.min(100, Math.round((Math.min(visibleProductCount, filteredProducts.length) / filteredProducts.length) * 100))}%` }}
                        />
                      </div>
                    </div>

                    {visibleProductCount < filteredProducts.length && (
                      <button 
                        type="button"
                        className="stitch-load-more-btn"
                        onClick={() => setVisibleProductCount(prev => prev + 12)}
                      >
                        <span>عرض المزيد من الموديلات</span>
                        <span className="stitch-load-more-icon">↓</span>
                      </button>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : (
        <>
          {/* 3. VISUAL CATEGORY IMAGE SHOWCASE (WARM EDITORIAL & QUIET LUXURY VERTICAL STYLE) */}
          {(selectedCategory === 'all' && !searchQuery.trim()) && (
            <div className="luxury-editorial-categories-wrapper">
              <div className="luxury-editorial-header">
                <span className="luxury-editorial-badge">— SÉLECTION & COLLECTIONS —</span>
                <h2 className="luxury-editorial-title">L'Art de la Nuit & de l'Élégance</h2>
                <p className="luxury-editorial-sub">تشكيلات حصرية مصممة لراحتكِ وسحركِ الدائم في المنزل</p>
              </div>
              {visibleCategoriesList.filter(cat => cat && cat.id !== 'all').length > 0 ? (
                visibleCategoriesList
                  .filter(cat => cat && cat.id !== 'all')
                  .map((cat, idx, arr) => (
                    <React.Fragment key={cat.id}>
                      <CategoryShowcaseCard 
                        cat={cat}
                        catProducts={effectiveProducts}
                        onSelectCategory={(catId) => { 
                          savedHomeScrollPosRef.current = window.scrollY || document.documentElement.scrollTop || 0;
                          setSelectedCategory(catId); 
                          setCategoryOrigin('home');
                          setActivePage('shop'); 
                          setVisibleProductCount(12); 
                          window.scrollTo({ top: 0, behavior: 'smooth' }); 
                        }}
                        idx={idx}
                      />
                    {idx < arr.length - 1 && (
                      <div className="autumn-cashmere-wave-divider" aria-hidden="true">
                        <svg width="100%" height="44" viewBox="0 0 600 44" fill="none" xmlns="http://www.w3.org/2000/svg" className="cashmere-wave-svg">
                          <defs>
                            <linearGradient id={`cashmereRibbonGrad-${idx}`} x1="0%" y1="0%" x2="100%" y2="0%">
                              <stop offset="0%" stopColor="#800020" stopOpacity="0" />
                              <stop offset="15%" stopColor="#C89D7C" stopOpacity="0.3" />
                              <stop offset="38%" stopColor="#D97706" stopOpacity="0.75" />
                              <stop offset="50%" stopColor="#800020" stopOpacity="0.9" />
                              <stop offset="62%" stopColor="#D97706" stopOpacity="0.75" />
                              <stop offset="85%" stopColor="#C89D7C" stopOpacity="0.3" />
                              <stop offset="100%" stopColor="#800020" stopOpacity="0" />
                            </linearGradient>

                            <linearGradient id={`cashmereThreadGrad-${idx}`} x1="0%" y1="0%" x2="100%" y2="0%">
                              <stop offset="5%" stopColor="#B45309" stopOpacity="0" />
                              <stop offset="25%" stopColor="#D99B6A" stopOpacity="0.4" />
                              <stop offset="50%" stopColor="#9A1D3A" stopOpacity="0.5" />
                              <stop offset="75%" stopColor="#D99B6A" stopOpacity="0.4" />
                              <stop offset="95%" stopColor="#B45309" stopOpacity="0" />
                            </linearGradient>

                            <radialGradient id={`autumnLeafGrad-${idx}`} cx="45%" cy="35%" r="65%">
                              <stop offset="0%" stopColor="#FBBF24" />
                              <stop offset="30%" stopColor="#EA580C" />
                              <stop offset="70%" stopColor="#BE123C" />
                              <stop offset="100%" stopColor="#650019" />
                            </radialGradient>

                            <linearGradient id={`leafVeinGrad-${idx}`} x1="0" y1="20" x2="0" y2="-20" gradientUnits="userSpaceOnUse">
                              <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.9" />
                              <stop offset="100%" stopColor="#FFFBEB" stopOpacity="0.75" />
                            </linearGradient>

                            <filter id={`leafGlow-${idx}`} x="-30%" y="-30%" width="160%" height="160%">
                              <feDropShadow dx="0" dy="2.5" stdDeviation="3.5" floodColor="#4C0519" floodOpacity="0.35" />
                            </filter>
                          </defs>

                          {/* Secondary Woven Thread */}
                          <path 
                            d="M 20 25 Q 120 14, 210 24 T 300 25 T 390 24 T 580 25" 
                            stroke={`url(#cashmereThreadGrad-${idx})`} 
                            strokeWidth="1.2" 
                            strokeDasharray="4 3"
                            fill="none" 
                          />

                          {/* Primary Cashmere Ribbon Wave */}
                          <path 
                            d="M 10 22 C 80 22, 140 13, 220 22 C 260 27, 280 28, 300 28 C 320 28, 340 27, 380 22 C 460 13, 520 22, 590 22" 
                            stroke={`url(#cashmereRibbonGrad-${idx})`} 
                            strokeWidth="2.2" 
                            strokeLinecap="round"
                            fill="none" 
                          />

                          {/* Subtle Micro Accents on Crests */}
                          <circle cx="170" cy="17" r="1.5" fill="#F59E0B" opacity="0.65" />
                          <circle cx="430" cy="17" r="1.5" fill="#F59E0B" opacity="0.65" />

                          {/* Floating Botanical Autumn Maple Leaf Resting on Wave */}
                          <g filter={`url(#leafGlow-${idx})`} transform="translate(300, 18) rotate(11)">
                            {/* Natural Curved Stem */}
                            <path d="M 0 16 C 1 20, 3 24, 5.5 28" stroke="#7C2D12" strokeWidth="1.8" strokeLinecap="round" fill="none" />
                            <path d="M 0 16 C 1 20, 3 24, 5.5 28" stroke="#FDE68A" strokeWidth="0.75" strokeLinecap="round" fill="none" opacity="0.7" />

                            {/* Organic Botanical Maple Leaf Blade */}
                            <path 
                              d="M 0 16
                                 C -4 16, -8 13.5, -12 11
                                 C -11 9, -9 7.5, -9 6
                                 C -13 6.5, -17.5 4, -22 1
                                 C -19.5 -0.5, -16 -1.5, -14 -3
                                 C -16.5 -5, -17.5 -7, -18 -8.5
                                 C -14 -7.5, -11.5 -7, -9.5 -8.5
                                 C -10.5 -12, -10 -14, -9 -15.5
                                 C -6.5 -13.5, -4.5 -13, -4 -13.5
                                 C -2.5 -16.5, -1 -19.5, 0 -22
                                 C 1 -19.5, 2.5 -16.5, 4 -13.5
                                 C 4.5 -13, 6.5 -13.5, 9 -15.5
                                 C 10 -14, 10.5 -12, 9.5 -8.5
                                 C 11.5 -7, 14 -7.5, 18 -8.5
                                 C 17.5 -7, 16.5 -5, 14 -3
                                 C 16 -1.5, 19.5 -0.5, 22 1
                                 C 17.5 4, 13 6.5, 9 6
                                 C 9 7.5, 11 9, 12 11
                                 C 8 13.5, 4 16, 0 16 Z"
                              fill={`url(#autumnLeafGrad-${idx})`}
                              stroke="#7C2D12"
                              strokeWidth="0.85"
                            />

                            {/* Subtle 3D Leaf Highlight */}
                            <path 
                              d="M 0 -20 C 3 -13, 10 -6, 12 0 C 6 5, 2 11, 0 15 Z"
                              fill="white"
                              opacity="0.09"
                            />

                            {/* Delicate Organic Leaf Veins */}
                            {/* Central spine */}
                            <path d="M 0 16 Q 0.5 0, 0 -20" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="1.2" strokeLinecap="round" />
                            
                            {/* Left primary branch */}
                            <path d="M 0 10 C -4 5, -11 2, -20 1" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="0.9" strokeLinecap="round" opacity="0.85" />
                            <path d="M -9 4 C -12 0, -15 -4, -16.5 -7.5" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="0.65" strokeLinecap="round" opacity="0.75" />
                            
                            {/* Right primary branch */}
                            <path d="M 0 10 C 4 5, 11 2, 20 1" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="0.9" strokeLinecap="round" opacity="0.85" />
                            <path d="M 9 4 C 12 0, 15 -4, 16.5 -7.5" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="0.65" strokeLinecap="round" opacity="0.75" />
                            
                            {/* Upper lobe branches */}
                            <path d="M 0 2 Q -4 -3, -7.5 -13.5" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="0.65" strokeLinecap="round" opacity="0.7" />
                            <path d="M 0 2 Q 4 -3, 7.5 -13.5" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="0.65" strokeLinecap="round" opacity="0.7" />
                            
                            {/* Basal branches */}
                            <path d="M 0 13 Q -5 12.5, -10 10.5" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="0.6" strokeLinecap="round" opacity="0.65" />
                            <path d="M 0 13 Q 5 12.5, 10 10.5" stroke={`url(#leafVeinGrad-${idx})`} strokeWidth="0.6" strokeLinecap="round" opacity="0.65" />
                          </g>
                        </svg>
                      </div>
                    )}
                  </React.Fragment>
                ))
              ) : (
                DEFAULT_CATEGORIES
                  .filter(cat => cat && cat.id !== 'all')
                  .map((cat, idx) => (
                    <CategoryShowcaseCard 
                      key={cat.id}
                      cat={cat}
                      catProducts={effectiveProducts}
                      onSelectCategory={(catId) => { 
                        savedHomeScrollPosRef.current = window.scrollY || document.documentElement.scrollTop || 0;
                        setSelectedCategory(catId); 
                        setCategoryOrigin('home');
                        setActivePage('shop'); 
                        setVisibleProductCount(12); 
                        window.scrollTo({ top: 0, behavior: 'smooth' }); 
                      }}
                      idx={idx}
                    />
                  ))
              )}
            </div>
          )}

          {/* 4. MAZYOUD.COM STYLE EDITORIAL STORY SECTION (SEO BLOCK) ON HOMEPAGE */}
          {(selectedCategory === 'all' && !searchQuery.trim()) ? (
            <section className="mazyoud-editorial-story-section animate-fade-in" aria-label="À propos de Pyjama DZ">
              <div className="mazyoud-editorial-story-card">
                <h3 className="mazyoud-editorial-title">
                  {storeNameDisplay || 'Pyjama DZ'} est la boutique N°1 de shopping en ligne de pyjamas et tenues d’intérieur pour femmes en Algérie !
                </h3>

                <p className="mazyoud-editorial-body">
                  Explorez les collections exclusives de vêtements de nuit et homewear sur <strong>{storeNameDisplay || 'Pyjama DZ'}</strong>, votre grand magasin en ligne pour le confort et l’élégance à la maison. Chez <strong>{storeNameDisplay || 'Pyjama DZ'}</strong>, nous savons combien chaque femme aspire à s'offrir ce qu’il y a de plus raffiné pour ses moments de détente et de repos. C’est pourquoi nous sélectionnons avec une rigueur absolue des matières nobles et soyeuses : du <strong>satin de soie fluide</strong> au <strong>pur coton naturel respirant</strong>, en passant par nos <strong>ensembles d'automne et d'hiver chaleureux</strong> et nos <strong>trousseaux de mariée prestigieux</strong>.
                </p>

                <p className="mazyoud-editorial-body">
                  De la soirée cocooning au coucher paisible, chaque modèle allie coupes flatteuses, finitions de haute couture et douceur incomparable. Nous mettons un point d'honneur à vous faire vivre une expérience de shopping sans pareil : des achats en ligne pratiques, sans tracas et 100% sécurisés, avec un <strong>service de livraison express couvrant l'ensemble des 58 wilayas</strong> d’Algérie, le <strong>paiement en espèces à la livraison</strong> et l'assurance absolue de <strong>pouvoir ouvrir et vérifier votre colis avant de régler</strong> le livreur.
                </p>

                <p className="mazyoud-editorial-body">
                  Faites de votre maison un havre de paix et de féminité avec <strong>{storeNameDisplay || 'Pyjama DZ'}</strong>. Découvrez dès maintenant notre gamme complète : pyjamas 2 et 3 pièces, robes de chambre soyeuses, nuisettes romantiques, pantoufles et accessoires d'intérieur, et bien plus encore.
                </p>
              </div>
            </section>
          ) : searchQuery.trim() ? (
            <>
              {/* Search Results Header */}
              <div id="products-grid-anchor" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '24px 0 16px', padding: '0 8px', borderBottom: '2px solid #F1F5F9', paddingBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '1.6rem' }}>🔍</span>
                  <div>
                    <h2 style={{ fontSize: '1.35rem', fontWeight: 900, color: '#1E293B', margin: 0 }}>
                      نتائج البحث عن: "{searchQuery}"
                    </h2>
                    <span style={{ fontSize: '0.85rem', color: '#64748B', fontWeight: 700 }}>
                      {filteredProducts.length} منتج متاح حالياً
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedCategory('all'); setSearchQuery(''); setTempSearchQuery(''); scrollToProductsGrid(120); }}
                  style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', padding: '8px 16px', borderRadius: '12px', fontSize: '0.85rem', fontWeight: 800, color: '#475569', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  عرض جميع المنتجات <ArrowRight size={14} />
                </button>
              </div>

              {/* Search Results Grid */}
              <main className="products-grid">
                {filteredProducts.length > 0 ? (
                  filteredProducts.map(product => {
                    const isProductHotSale = Boolean(
                      selectedCategory === 'hot_sale' || 
                      selectedCategory === 'hot' || 
                      (Array.isArray(computedHotSaleIds) && computedHotSaleIds.includes(product.id)) ||
                      product?.isHotSale || 
                      product?.is_hot_sale || 
                      product?.hot_sale ||
                      (typeof product?.badge === 'string' && /hot\s*sale|top\s*vente|الأكثر\s*مبيع/i.test(product.badge)) ||
                      product?.category === 'hot_sale' ||
                      product?.category === 'hot'
                    );
                    return (
                      <ProductCardItem 
                        key={product.id} 
                        product={product} 
                        categoriesList={categoriesList}
                        wishlist={wishlist}
                        onToggleWishlist={toggleWishlist}
                        isHotSale={isProductHotSale}
                        onSelect={(p) => {
                          setActiveDetailProduct(p);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }} 
                        onCategorySelect={(catId) => {
                          setSelectedCategory(catId);
                          setSearchQuery('');
                          setTempSearchQuery('');
                          setActiveDetailProduct(null);
                          setActivePage('shop');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      />
                    );
                  })
                ) : (
                  <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '60px 20px', background: '#FFFFFF', borderRadius: '20px', border: '1px dashed #CBD5E1', margin: '20px 0' }}>
                    <span style={{ fontSize: '3rem', display: 'block', marginBottom: '12px' }}>📭</span>
                    <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#334155', margin: '0 0 8px' }}>لا توجد منتجات مطابقة لبحثك</h3>
                    <p style={{ fontSize: '0.95rem', color: '#64748B', margin: '0 0 18px' }}>يرجى التحقق من الكلمات أو تصفح كافة الأقسام</p>
                    <button
                      type="button"
                      onClick={() => { setSearchQuery(''); setTempSearchQuery(''); }}
                      style={{ background: 'linear-gradient(135deg, #800020, #E11D48)', color: '#FFF', border: 'none', padding: '10px 24px', borderRadius: '12px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      مسح البحث وعرض كل المنتجات
                    </button>
                  </div>
                )}
              </main>
            </>
          ) : null}
        </>
      )}

      {/* 4. INTERACTIVE FAQ ACCORDION SECTION */}
      {(selectedCategory === 'all' && !searchQuery.trim() && !activeDetailProduct && !activePage) && (
        <div id="faq-section" className="storefront-faq-container">
          <div className="section-title-wrapper">
            <h2>الأسئلة الشائعة / FAQ</h2>
            <p>كل ما تحتاجين معرفته حول الطلب، التوصيل والدفع فـ متجر Pyjama DZ</p>
          </div>
          <div className="faq-accordion-list">
            {[
              {
                id: 1,
                q: "كم يستغرق وقت التوصيل إلى ولايتي؟",
                a: "يتم توصيل الطلبيات فـ مدة تتراوح بين 24 إلى 72 ساعة كأقصى حد لجميع الولايات الـ 58. نقوم بتأكيد الطلب عبر رسائل الواتساب (WhatsApp) أو عبر الهاتف مباشرة بعد إرسالك للنموذج."
              },
              {
                id: 2,
                q: "هل يمكنني فتح الطرد والتأكد من البيجاما قبل الدفع؟",
                a: "نعم 100%! نحن نضمن لك حق معاينة وفحص الطلبية قبل دفع المبلغ للموزع للحفاظ على ثقتكم التامة فـ جودة منتجاتنا."
              },
              {
                id: 4,
                q: "ما هي سياسة الإرجاع، الاستبدال واسترداد الأموال (Remboursement)؟",
                a: "نعم بكل تأكيد! يحق لزبائننا الكرام طلب استبدال المنتج أو استرجاع أموالهم كاملة (Remboursement) في مدة أقصاها 4 أيام من تاريخ استلام الطلبية، مع تحمّل الزبون لمصاريف التوصيل. يرجى فقط التواصل مع فريق خدمة الزبائن عبر الواتساب لتنسيق العملية بكل سهولة."
              }
            ].map((faq) => (
              <div key={faq.id} className={`faq-item ${openFaq === faq.id ? 'active' : ''}`}>
                <button
                  type="button"
                  className="faq-question-btn"
                  onClick={() => setOpenFaq(openFaq === faq.id ? null : faq.id)}
                >
                  <span>{faq.q}</span>
                  <span style={{ fontSize: '1.2rem', transition: 'transform 0.2s', transform: openFaq === faq.id ? 'rotate(180deg)' : 'rotate(0)' }}>
                    ▼
                  </span>
                </button>
                {openFaq === faq.id && (
                  <div className="faq-answer-content">
                    {faq.a}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4b. LUXURY INSTAGRAM REELS AUTOPLAY SHOWCASE ABOVE FOOTER */}
      <InstagramReelsStrip
        rawReels={settings?.instagram_reels}
        instagramProfileUrl={instaUrl}
      />

      {/* 5. LUXURY CONFISERIEDUBONHEUR-STYLE FOOTER */}
      <footer className="whb-footer">
        {/* Trust Badges Bar */}
        <div className="footer-trust-badges-bar">
          <div className="footer-trust-badge-item" onClick={() => { setActivePage('tariffs'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} style={{ cursor: 'pointer' }}>
            <span>🚚</span>
            <span>Livraison 58 wilayas (Tarifs)</span>
          </div>
          <div className="footer-trust-badge-item">
            <span>💰</span>
            <span>Paiement à la livraison</span>
          </div>
          <div className="footer-trust-badge-item">
            <span>✅</span>
            <span>Produits 100% originaux</span>
          </div>
          <div className="footer-trust-badge-item">
            <span>⭐</span>
            <span>+591K abonnés</span>
          </div>
          <div className="footer-trust-badge-item">
            <span>🏪</span>
            <span>Magasin Pyjama DZ</span>
          </div>
        </div>

        {/* Centered Luxury Brand Footer Block */}
        <div className="whb-footer-columns" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '20px', maxWidth: '800px', margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img src="/favicon.svg?v=4" alt="Pyjama DZ" style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', background: '#fff', padding: 2 }} />
            <span style={{ fontSize: '1.4rem', fontWeight: 900, color: '#FFFFFF' }}>{storeNameDisplay}</span>
          </div>
          <p style={{ margin: 0, color: '#94A3B8', fontSize: '0.92rem', maxWidth: '600px', lineHeight: 1.6 }}>
            المتجر الأول فـ الجزائر المتخصص فـ بيجامات الساتان الفاخرة، القطن الطبيعي وأطقم العرائس. أكثر من 5000 زبونة راضية مع خدمة توصيل سريعة والدفع عند الاستلام.
          </p>
          <div className="footer-social-row" style={{ justifyContent: 'center' }}>
            <a href={instaUrl} target="_blank" rel="noopener noreferrer" className="footer-social-btn insta" title="Instagram">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
              </svg>
            </a>
            <a href={fbUrl} target="_blank" rel="noopener noreferrer" className="footer-social-btn fb" title="Facebook">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
              </svg>
            </a>
            <a href={waUrl} target="_blank" rel="noopener noreferrer" className="footer-social-btn wa" title="WhatsApp">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M12.012 2c-5.506 0-9.989 4.478-9.99 9.984a9.96 9.96 0 0 0 1.333 4.982L2 22l5.233-1.372a9.948 9.948 0 0 0 4.777 1.217h.005c5.505 0 9.989-4.478 9.99-9.984A9.974 9.974 0 0 0 12.012 2zm5.727 14.126c-.304.857-1.47 1.57-2.029 1.631-.56.06-1.12.083-4.256-1.22-3.136-1.303-5.132-4.502-5.289-4.71-.157-.209-1.282-1.709-1.282-3.262 0-1.554.811-2.317 1.101-2.617.29-.3.633-.375.845-.375.213 0 .426.002.612.011.196.01.46-.073.719.553.266.641.91 2.223.988 2.385.079.162.132.35.025.564-.107.214-.162.348-.321.533-.159.186-.334.412-.477.553-.159.157-.326.329-.142.646.184.318.82 1.353 1.758 2.193.937.84 1.728 1.103 2.106 1.293.379.19.601.157.822-.1.22-.257.939-1.092 1.192-1.467.254-.376.508-.314.857-.183.349.131 2.22 1.05 2.599 1.24.38.19.633.284.724.444.092.16.092.923-.212 1.78z" />
              </svg>
            </a>
            <a href={tiktokUrl} target="_blank" rel="noopener noreferrer" className="footer-social-btn tiktok" title="TikTok">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.82.56-1.33 1.52-1.34 2.52-.04.99.41 1.98 1.19 2.58.82.63 1.95.82 2.94.52 1.05-.31 1.89-1.18 2.14-2.25.13-.53.18-1.08.18-1.62.02-4.5.01-9 .01-13.5z"/>
              </svg>
            </a>
          </div>

          {/* 6 Custom Footer Links requested by user */}
          <div className="footer-quick-links-row" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: '14px 22px', marginTop: '14px', fontSize: '0.88rem', fontWeight: 700 }}>
            <button type="button" onClick={() => { setActivePage('about'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="footer-link-btn" style={{ background: 'none', border: 'none', color: '#CBD5E1', cursor: 'pointer', transition: 'color 0.2s', padding: 0 }}>
              À propos de nous
            </button>

            <button type="button" onClick={() => { setActivePage('tariffs'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="footer-link-btn" style={{ background: 'none', border: 'none', color: '#CBD5E1', cursor: 'pointer', transition: 'color 0.2s', padding: 0 }}>
              Tarifs de livraison
            </button>

            <button type="button" onClick={() => { if (phoneList.length > 1) setIsPhoneModalOpen(true); else window.location.href = `tel:${rawPhone}`; }} className="footer-link-btn" style={{ background: 'none', border: 'none', color: '#CBD5E1', cursor: 'pointer', transition: 'color 0.2s', padding: 0 }}>
              Nous contacter
            </button>

            <button type="button" onClick={scrollToFaqSection} className="footer-link-btn" style={{ background: 'none', border: 'none', color: '#CBD5E1', cursor: 'pointer', transition: 'color 0.2s', padding: 0 }}>
              FAQ
            </button>

            <button type="button" onClick={() => { setActivePage('privacy'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="footer-link-btn" style={{ background: 'none', border: 'none', color: '#CBD5E1', cursor: 'pointer', transition: 'color 0.2s', padding: 0 }}>
              Politique de confidentialité
            </button>

            <button type="button" onClick={() => { setActivePage('terms'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="footer-link-btn" style={{ background: 'none', border: 'none', color: '#CBD5E1', cursor: 'pointer', transition: 'color 0.2s', padding: 0 }}>
              Termes & Conditions
            </button>
          </div>
        </div>

        {/* Sub-Footer Bar */}
        <div className="whb-copyright-bar">
          <div>© 2026 {storeNameDisplay}. Tous droits réservés.</div>
          <div>🛠️ Support technique 24/7</div>
          <div>💰 Paiement à la livraison uniquement (الدفع عند الاستلام فقط)</div>
        </div>
      </footer>
      </div>



      {/* Cart Drawer */}
      {isCartOpen && (
        <div 
          onClick={closeCartDrawer}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(0,0,0,0.6)', 
            backdropFilter: 'blur(3px)',
            zIndex: 10050, 
            display: 'flex', 
            justifyContent: 'flex-end',
            overflow: 'hidden'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            style={{ 
            width: '100%', 
            maxWidth: '480px', 
            background: '#F9F8F6', 
            height: '100%', 
            maxHeight: '100dvh',
            display: 'flex', 
            flexDirection: 'column', 
            boxShadow: '-10px 0 30px rgba(0,0,0,0.3)',
            animation: 'slideLeft 0.3s cubic-bezier(0.25, 0.46, 0.45, 0.94) forwards' 
          }}>
            <style>{`
              @keyframes slideLeft {
                from { transform: translateX(100%); }
                to { transform: translateX(0); }
              }
            `}</style>
            
            {/* Drawer Header */}
            <div style={{ padding: '18px 20px', background: 'white', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #E5E5E5', flexShrink: 0 }}>
              <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: 'var(--burgundy-dark)', display: 'flex', alignItems: 'center', gap: '10px' }}>
                <ShoppingCart size={24} color="var(--rose-primary)" /> 
                {checkoutStep ? 'إتمام الطلب (Checkout)' : 'سلة المشتريات (Panier)'}
              </h2>
              <button
                type="button"
                aria-label="إغلاق السلة / Fermer le panier"
                onClick={closeCartDrawer}
                style={{ background: '#F5F5F5', border: '1px solid #E2E8F0', color: '#334155', cursor: 'pointer', width: 40, height: 40, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
              >
                <X size={22} />
              </button>
            </div>

            {/* Drawer Body */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '20px', minHeight: 0, WebkitOverflowScrolling: 'touch' }}>
              {orderSuccess ? (
                <div style={{ textAlign: 'center', padding: '40px 20px' }}>
                  <CheckCircle2 size={80} color="var(--success)" style={{ margin: '0 auto 20px' }} />
                  <h4 style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--text-dark)', marginBottom: '12px' }}>
                    Merci beaucoup ! يعطيك الصحة
                  </h4>
                  <p style={{ color: 'var(--text-muted)', marginBottom: '32px', fontSize: '1.05rem', lineHeight: 1.6 }}>
                    Votre commande a été enregistrée avec succès.<br />
                    Notre équipe va vous appeler par téléphone dans quelques minutes pour confirmer l'expédition !
                  </p>
                  <button 
                    onClick={() => setIsCartOpen(false)} 
                    className="btn btn-primary" 
                    style={{ width: '100%', justifyContent: 'center', padding: '16px', fontSize: '1.1rem' }}
                  >
                    Continuer mon shopping
                  </button>
                </div>
              ) : cartItems.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '60px 20px', color: '#888' }}>
                  <ShoppingBag size={64} style={{ opacity: 0.3, margin: '0 auto 20px' }} />
                  <h3 style={{ fontSize: '1.3rem', fontWeight: 700, color: '#555' }}>Votre panier est vide</h3>
                  <p style={{ marginTop: '10px' }}>Ajoutez des produits pour commencer.</p>
                  <button onClick={() => setIsCartOpen(false)} className="btn btn-secondary" style={{ marginTop: '24px' }}>Parcourir la boutique</button>
                </div>
              ) : checkoutStep ? (
                // Checkout Form
                <form id="checkout-form" onSubmit={handleSubmitOrder} className="animate-fade-up">
                  <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)' }}>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 800, marginBottom: '20px', color: 'var(--burgundy)', borderBottom: '2px solid #F0F0F0', paddingBottom: '10px' }}>
                      Informations de livraison
                    </h3>

                    <DeliveryFormFields
                      compact={false}
                      onUserInteract={markFormInteracted}
                      clientName={clientName}
                      setClientName={setClientName}
                      phone={phone}
                      setPhone={setPhone}
                      wilaya={wilaya}
                      setWilaya={setWilaya}
                      commune={commune}
                      setCommune={setCommune}
                      availableCommunes={availableCommunes}
                      deliveryCompany={deliveryCompany}
                      setDeliveryCompany={setDeliveryCompany}
                      deliveryMode={deliveryMode}
                      setDeliveryMode={setDeliveryMode}
                      selectedOffice={selectedOffice}
                      setSelectedOffice={setSelectedOffice}
                      availableOfficesForWilaya={availableOfficesForWilaya}
                      isBureauDelivery={isBureauDelivery}
                      yalidineRate={yalidineRate}
                      zrRate={zrRate}
                      deliveryFee={calculatedDeliveryFee}
                      subtotal={cartTotal}
                      itemsSummaryLabel={`مجموع المنتجات (${cartItems.reduce((acc, i) => acc + (i.qty || 1), 0)} قطعة)`}
                    />
                  </div>
                </form>
              ) : (
                // Cart Items List
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  {cartItems.map((item) => {
                    const currentProduct = item._productRef;
                    const availableColors = Array.isArray(currentProduct?.colorVariants) ? currentProduct.colorVariants : [];
                    const currentColorObj = availableColors.find(cv => cv?.color && item.color && cv.color.trim().toLowerCase() === item.color.trim().toLowerCase());
                    const itemDisplayImage = currentColorObj?.image || item.image || '';
                    const rawCartSizes = currentColorObj?.stock && typeof currentColorObj.stock === 'object' ? Object.keys(currentColorObj.stock) : (Array.isArray(currentProduct?.sizes) ? currentProduct.sizes : (typeof currentProduct?.sizes === 'string' ? currentProduct.sizes.split(/[,/-]/).map(s => s.trim()).filter(Boolean) : ["Standard"]));
                    const availableSizes = Array.isArray(rawCartSizes) && rawCartSizes.length > 0 ? rawCartSizes : ["Standard"];

                    return (
                      <div key={item.cartItemId} style={{ background: 'white', borderRadius: '16px', padding: '16px', display: 'flex', gap: '16px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)', position: 'relative' }}>
                        <img loading="lazy" decoding="async" src={itemDisplayImage} alt={item.product || ''} style={{ width: '85px', height: '110px', objectFit: 'cover', borderRadius: '10px' }} />
                        <div style={{ flex: 1 }}>
                          <h4 style={{ fontSize: '1rem', fontWeight: 800, marginBottom: '4px', paddingRight: '24px' }}>{item.product || ''}</h4>
                           <p style={{ color: 'var(--burgundy)', fontWeight: 900, fontSize: '1.05rem', marginBottom: '12px', direction: 'ltr' }}>
                             {formatPrice(getCartItemPrice(item))} DA
                             {getCartItemPrice(item) < Number(item.price) && (
                               <span style={{ fontSize: '0.82rem', color: '#64748B', textDecoration: 'line-through', marginRight: '6px', fontWeight: 500, direction: 'ltr' }}>
                                 {formatPrice(item.price)} DA
                               </span>
                             )}
                           </p>
                          
                          {/* Options */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            {/* Color selection with colored squares (moraba3aat mlwliin) */}
                            {availableColors.length > 0 && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                <span style={{ fontSize: '0.8rem', color: '#555', fontWeight: 700 }}>
                                  🎨 اللون: <strong style={{ color: 'var(--burgundy)' }}>{item.color || ''}</strong>
                                </span>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                  {availableColors.map((cv, cvIdx) => {
                                    const isSelected = item.color === cv?.color;
                                    return (
                                      <button
                                        key={cv?.color || cvIdx}
                                        type="button"
                                        onClick={() => updateCartItem(item.cartItemId, 'colorVariant', cv)}
                                        title={`${cv?.color || ''}`}
                                        style={{
                                          width: '30px',
                                          height: '30px',
                                          borderRadius: '8px',
                                          background: cv?.colorHex || '#CBD5E1',
                                          border: isSelected ? '3px solid var(--burgundy)' : '2px solid #E2E8F0',
                                          boxShadow: isSelected ? '0 0 0 2px rgba(128,0,32,0.3)' : '0 2px 4px rgba(0,0,0,0.1)',
                                          cursor: 'pointer',
                                          transform: isSelected ? 'scale(1.1)' : 'scale(1)',
                                          transition: 'all 0.2s ease',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center'
                                        }}
                                      >
                                        {isSelected && <Check size={16} color={cv?.colorHex && (cv.colorHex.toLowerCase() === '#ffffff' || cv.colorHex.toLowerCase() === '#fff') ? '#000' : '#FFF'} style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                            
                            {/* Size */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <span style={{ fontSize: '0.8rem', color: '#777', width: '45px' }}>Taille:</span>
                              <select 
                                value={item.size || ''}
                                onChange={(e) => updateCartItem(item.cartItemId, 'size', e.target.value)}
                                style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #DDD', fontSize: '0.85rem', flex: 1, outline: 'none' }}
                              >
                                {availableSizes.map(sz => (
                                  <option key={sz} value={sz}>{sz}</option>
                                ))}
                              </select>
                            </div>
                            
                            {/* Out of Stock Warning & Restock Request Button */}
                            {(() => {
                              const sizeStock = getItemSizeStock(item, products);
                              const isItemOutOfStock = sizeStock === 0;
                              if (!isItemOutOfStock) return null;
                              return (
                                <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '10px', padding: '10px', marginTop: '4px' }}>
                                  <div style={{ color: '#991B1B', fontSize: '0.82rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                                    <AlertTriangle size={16} /> المقاس ({item.size}) غير متوفر حالياً في السطوك
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setWaitlistModalItem(item);
                                      setWaitlistName('');
                                      setWaitlistPhone('');
                                      setWaitlistError('');
                                      setWaitlistSuccess(false);
                                    }}
                                    style={{
                                      background: 'var(--burgundy)',
                                      color: 'white',
                                      border: 'none',
                                      borderRadius: '8px',
                                      padding: '10px 12px',
                                      fontSize: '0.88rem',
                                      fontWeight: 800,
                                      cursor: 'pointer',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      gap: '6px',
                                      width: '100%',
                                      boxShadow: '0 4px 10px rgba(128,0,32,0.25)',
                                      transition: 'transform 0.2s ease'
                                    }}
                                  >
                                    <Bell size={16} /> 🔔 طلب إشعار عند توفر المخزون (تسجيل رقمك)
                                  </button>
                                </div>
                              );
                            })()}
                          </div>
                        </div>

                        {/* Remove absolute */}
                        <button 
                          onClick={() => removeCartItem(item.cartItemId)}
                          style={{ position: 'absolute', top: '12px', right: '12px', background: '#FFF0F0', border: 'none', color: '#D32F2F', width: '32px', height: '32px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Drawer Footer */}
            {!orderSuccess && cartItems.length > 0 && (
              <div style={{ background: 'white', padding: '20px 24px', borderTop: '1px solid #E5E5E5', boxShadow: '0 -4px 20px rgba(0,0,0,0.05)', flexShrink: 0 }}>
                {/* Free Shipping 10,000 DA Goal Bar */}
                <div style={{
                  background: isFreeShippingEligible ? 'linear-gradient(135deg, #F0FDF4, #DCFCE7)' : '#F8FAFC',
                  border: isFreeShippingEligible ? '1.5px solid #86EFAC' : '1px solid #E2E8F0',
                  borderRadius: '14px',
                  padding: '10px 14px',
                  marginBottom: '16px',
                  boxShadow: isFreeShippingEligible ? '0 2px 10px rgba(34, 197, 94, 0.12)' : 'none'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', fontSize: '0.84rem', fontWeight: 800 }}>
                    {isFreeShippingEligible ? (
                      <span style={{ color: '#15803D', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        🎉 مبروك! حصلت على توصيل مجاني 100%! 🎁
                      </span>
                    ) : (
                      <span style={{ color: '#334155' }}>
                        أضف <strong style={{ color: '#E11D48', direction: 'ltr', display: 'inline-block' }}>{formatPrice(10000 - cartTotal)} DA</strong> للاستفادة من <strong>التوصيل المجاني</strong>! 🚚
                      </span>
                    )}
                    <span style={{ color: isFreeShippingEligible ? '#15803D' : '#64748B', fontSize: '0.78rem' }}>
                      {Math.min(100, Math.round((cartTotal / 10000) * 100))}%
                    </span>
                  </div>
                  <div style={{ width: '100%', height: '7px', background: '#E2E8F0', borderRadius: '999px', overflow: 'hidden' }}>
                    <div style={{
                      width: `${Math.min(100, Math.max(5, (cartTotal / 10000) * 100))}%`,
                      height: '100%',
                      background: isFreeShippingEligible ? 'linear-gradient(90deg, #22C55E, #16A34A)' : 'linear-gradient(90deg, #E11D48, #BE123C)',
                      borderRadius: '999px',
                      transition: 'width 0.4s ease'
                    }} />
                  </div>
                </div>

                <div style={{ marginBottom: '18px' }}>
                  {checkoutStep ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748B' }}>
                        <span>مجموع السلع:</span>
                        <strong style={{ color: '#1E293B', direction: 'ltr' }}>{formatPrice(cartTotal)} DA</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: isFreeShippingEligible ? '#15803D' : '#059669' }}>
                        <span>سعر التوصيل ({wilaya.split('-')[1]?.trim() || wilaya}):</span>
                        {isFreeShippingEligible ? (
                          <strong style={{ color: '#15803D', background: '#DCFCE7', padding: '2px 8px', borderRadius: '6px', fontSize: '0.85rem' }}>
                            0 DA (مجاني 🎁)
                          </strong>
                        ) : (
                          <strong style={{ color: '#059669', direction: 'ltr' }}>+{formatPrice(calculatedDeliveryFee)} DA</strong>
                        )}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', borderTop: '1px solid #E2E8F0', paddingTop: '8px' }}>
                        <span style={{ fontSize: '1.05rem', color: '#1E293B', fontWeight: 800 }}>المبلغ الإجمالي الكلي</span>
                        <span style={{ fontSize: '1.5rem', color: 'var(--burgundy-dark)', fontWeight: 900, direction: 'ltr' }}>{formatPrice(cartTotal + calculatedDeliveryFee)} DA</span>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <span style={{ fontSize: '1.2rem', color: '#555', fontWeight: 600, display: 'block' }}>Total</span>
                        <span style={{ fontSize: '0.75rem', color: isFreeShippingEligible ? '#15803D' : '#64748B' }}>
                          {isFreeShippingEligible ? '🎉 مؤهل للتوصيل المجاني 100%' : '(سعر التوصيل يضاف عند اختيار الولاية)'}
                        </span>
                      </div>
                      <span style={{ fontSize: '1.6rem', color: 'var(--burgundy-dark)', fontWeight: 900, direction: 'ltr' }}>{formatPrice(cartTotal)} DA</span>
                    </div>
                  )}
                </div>
                
                {(() => {
                  const hasAnyOutOfStockItem = cartItems.some(item => getItemSizeStock(item, products) === 0);
                  if (hasAnyOutOfStockItem) {
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <button 
                          type="button"
                          disabled
                          onClick={() => alert('تنبيه: يوجد منتج نافذ في السلة. يرجى الضغط على "طلب إشعار عند توفر المخزون" لتسجيل رقمك أو حذف القطعة من السلة لتتمكن من إتمام الطلب.')}
                          style={{ 
                            width: '100%', 
                            padding: '16px', 
                            fontSize: '1.05rem', 
                            fontWeight: 800,
                            justifyContent: 'center',
                            background: '#94A3B8',
                            color: 'white',
                            borderRadius: '10px',
                            border: 'none',
                            cursor: 'not-allowed',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            opacity: 0.9
                          }}
                        >
                          ⚠️ يرجى تسوية المقاسات النافذة أولاً <ArrowRight size={20} />
                        </button>
                        <p style={{ fontSize: '0.8rem', color: '#D32F2F', textAlign: 'center', fontWeight: 800, margin: 0, lineHeight: 1.4 }}>
                          تنبيه: لا يمكنك إتمام الطلب لأن مقاساً في السلة نافذ من السطوك. يرجى الضغط على "طلب إشعار عند توفر المخزون" لتسجيل رقمك أو حذف القطعة.
                        </p>
                      </div>
                    );
                  }

                  if (checkoutStep) {
                    return (
                      <div style={{ display: 'flex', gap: '12px' }}>
                        <button 
                          type="button"
                          onClick={() => {
                            flushAbandonedOrderRef.current?.(false);
                            setCheckoutStep(false);
                          }}
                          className="btn btn-secondary"
                          style={{ padding: '16px', flex: '0 0 auto' }}
                        >
                          Retour
                        </button>
                        <button 
                          type="submit" form="checkout-form"
                          className="btn btn-primary" 
                          style={{ flex: 1, padding: '16px', fontSize: '1.1rem', justifyContent: 'center' }}
                        >
                          <CheckCircle2 size={20} /> التأكيد (Confirmer)
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <button 
                        type="button"
                        onClick={() => {
                          setIsCartOpen(false);
                          setActiveDetailProduct(null);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        style={{
                          width: '100%',
                          padding: '14px',
                          fontSize: '1rem',
                          fontWeight: 800,
                          background: '#FFF1F2',
                          color: '#E11D48',
                          border: '1.5px solid #FECDD3',
                          borderRadius: '12px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '8px',
                          boxShadow: '0 2px 8px rgba(225, 29, 72, 0.08)',
                          transition: 'all 0.2s ease'
                        }}
                      >
                        🛍️ متابعة التسوق (إضافة منتجات أخرى) / Continuer mes achats
                      </button>

                      <button 
                        type="button"
                        onClick={() => setCheckoutStep(true)}
                        className="btn btn-primary" 
                        style={{ width: '100%', padding: '16px', fontSize: '1.15rem', justifyContent: 'center' }}
                      >
                        Passer à la caisse (إتمام الطلب) <ArrowRight size={20} />
                      </button>
                    </div>
                  );
                })()}
                
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8px', marginTop: '16px', color: '#1F8A55', fontSize: '0.85rem', fontWeight: 600 }}>
                  <ShieldCheck size={16} /> Paiement à la livraison 100% sécurisé
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Phone Selection Modal */}
      {isPhoneModalOpen && (
        <div 
          onClick={() => setIsPhoneModalOpen(false)}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(0,0,0,0.6)', 
            backdropFilter: 'blur(4px)',
            zIndex: 10000, 
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-up"
            style={{ 
              background: 'white', 
              borderRadius: '20px', 
              padding: '28px 24px', 
              width: '100%', 
              maxWidth: '380px',
              boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
              textAlign: 'center',
              position: 'relative'
            }}
          >
            <button 
              onClick={() => setIsPhoneModalOpen(false)}
              style={{ position: 'absolute', top: '16px', right: '16px', background: '#F5F5F5', border: 'none', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#666' }}
            >
              <X size={18} />
            </button>
            <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: '#E3F2FD', color: '#1E88E5', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
              <PhoneCall size={28} />
            </div>
            <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--burgundy-dark)', marginBottom: '8px' }}>
              تواصل معنا — Nous contacter 💬
            </h3>
            <p style={{ fontSize: '0.9rem', color: '#666', marginBottom: '20px' }}>
              اختر طريقة التواصل المناسبة لك (عبر الواتساب أو الاتصال المباشر):
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {/* WhatsApp Contact Button */}
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 18px',
                  background: '#F0FDF4',
                  border: '1.5px solid #86EFAC',
                  borderRadius: '14px',
                  color: '#166534',
                  textDecoration: 'none',
                  fontWeight: 900,
                  fontSize: '1.05rem',
                  transition: 'all 0.2s',
                  boxShadow: '0 4px 12px rgba(37, 211, 102, 0.12)'
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#25D366' }}>
                  <MessageCircle size={22} />
                  <span>تواصل عبر الواتساب (WhatsApp)</span>
                </span>
                <span style={{ fontWeight: 900, color: '#166534' }}>💬</span>
              </a>

              {/* Phone Numbers List */}
              {phoneList.map((num, idx) => (
                <a
                  key={idx}
                  href={`tel:${num}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '14px 18px',
                    background: '#F8FAFC',
                    border: '1.5px solid #E2E8F0',
                    borderRadius: '14px',
                    color: '#1E293B',
                    textDecoration: 'none',
                    fontWeight: 800,
                    fontSize: '1.1rem',
                    transition: 'all 0.2s',
                    direction: 'ltr'
                  }}
                  onMouseOver={(e) => {
                    e.currentTarget.style.borderColor = '#3B82F6';
                    e.currentTarget.style.background = '#EFF6FF';
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.borderColor = '#E2E8F0';
                    e.currentTarget.style.background = '#F8FAFC';
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#3B82F6' }}>
                    <PhoneCall size={20} />
                    <span>رقم {idx + 1}</span>
                  </span>
                  <span style={{ fontWeight: 900, color: '#0F172A' }}>{num}</span>
                </a>
              ))}

              {/* Google Maps Location Button */}
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '14px 18px',
                    background: '#FEF2F2',
                    border: '1.5px solid #FCA5A5',
                    borderRadius: '14px',
                    color: '#991B1B',
                    textDecoration: 'none',
                    fontWeight: 900,
                    fontSize: '1.05rem',
                    transition: 'all 0.2s',
                    boxShadow: '0 4px 12px rgba(239, 68, 68, 0.12)',
                    marginTop: '2px'
                  }}
                  onMouseOver={(e) => {
                    e.currentTarget.style.borderColor = '#EF4444';
                    e.currentTarget.style.background = '#FEE2E2';
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.borderColor = '#FCA5A5';
                    e.currentTarget.style.background = '#FEF2F2';
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#EA4335' }}>
                    <MapPin size={22} />
                    <span>موقع المحل (Google Maps)</span>
                  </span>
                  <span style={{ fontWeight: 900, color: '#991B1B' }}>📍</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Reclamation Modal */}
      {isReclamationOpen && (
        <div 
          onClick={() => setIsReclamationOpen(false)}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(15, 23, 42, 0.75)', 
            backdropFilter: 'blur(8px)',
            zIndex: 10020, 
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            boxSizing: 'border-box'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-up"
            style={{ 
              background: 'white', 
              borderRadius: '24px', 
              padding: '28px 24px', 
              width: '100%', 
              maxWidth: '480px',
              maxHeight: '92vh',
              overflowY: 'auto',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
              position: 'relative',
              direction: 'rtl',
              boxSizing: 'border-box'
            }}
          >
            <button 
              type="button" 
              onClick={() => setIsReclamationOpen(false)}
              style={{ position: 'absolute', top: '18px', left: '18px', background: '#F1F5F9', border: 'none', borderRadius: '50%', width: '38px', height: '38px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#475569', transition: 'all 0.2s' }}
            >
              <X size={20} />
            </button>
            
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '18px' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: '#FEF2F2', color: '#BE123C', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <span style={{ fontSize: '1.5rem' }}>📢</span>
              </div>
              <div style={{ textAlign: 'right' }}>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: 0 }}>
                  تقديم شكوى أو اقتراح
                </h3>
                <p style={{ fontSize: '0.82rem', color: '#64748B', margin: '3px 0 0' }}>
                  نهتم برأيكم ونتصل بكم مباشرة لحل أي مشكلة
                </p>
              </div>
            </div>

            <form onSubmit={handleReclamationSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ textAlign: 'right' }}>
                <label style={{ display: 'block', fontSize: '0.86rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>الاسم واللقب *</label>
                <input 
                  type="text" 
                  required
                  value={reclamationName}
                  onChange={(e) => setReclamationName(e.target.value)}
                  style={{ width: '100%', padding: '12px 16px', border: '1px solid #CBD5E1', borderRadius: '12px', fontSize: '0.92rem', outline: 'none', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ textAlign: 'right' }}>
                <label style={{ display: 'block', fontSize: '0.86rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  رقم الهاتف / الواتساب *
                </label>
                <input 
                  type="tel" 
                  required
                  value={reclamationWhatsapp}
                  onChange={(e) => setReclamationWhatsapp(e.target.value)}
                  style={{ width: '100%', padding: '12px 16px', border: '1.5px solid #BE123C', borderRadius: '12px', fontSize: '1rem', fontWeight: 700, outline: 'none', textAlign: 'left', direction: 'ltr', boxSizing: 'border-box', background: '#FFFDFD' }}
                />
              </div>

              <div style={{ textAlign: 'right' }}>
                <label style={{ display: 'block', fontSize: '0.86rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>تفاصيل الشكوى أو المشكلة بالتفصيل *</label>
                <textarea 
                  required
                  rows="4"
                  value={reclamationMessage}
                  onChange={(e) => setReclamationMessage(e.target.value)}
                  style={{ width: '100%', padding: '12px 16px', border: '1px solid #CBD5E1', borderRadius: '12px', fontSize: '0.92rem', outline: 'none', resize: 'vertical', boxSizing: 'border-box', lineHeight: 1.5 }}
                />
              </div>

              <button 
                type="submit"
                disabled={isSubmittingReclamation}
                style={{ 
                  background: 'linear-gradient(135deg, #800020, #BE123C)', 
                  color: 'white', 
                  border: 'none', 
                  borderRadius: '12px', 
                  padding: '14px', 
                  fontSize: '0.98rem', 
                  fontWeight: 800, 
                  cursor: 'pointer', 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center', 
                  gap: '8px',
                  boxShadow: '0 4px 14px rgba(190, 18, 60, 0.25)',
                  transition: 'opacity 0.2s',
                  marginTop: '4px'
                }}
              >
                {isSubmittingReclamation ? 'جاري الإرسال...' : 'إرسال الشكوى الآن 📢'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Waitlist Out-of-Stock Modal Popup */}
      {waitlistModalItem && (
        <div 
          onClick={() => setWaitlistModalItem(null)}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(0,0,0,0.65)', 
            backdropFilter: 'blur(4px)',
            zIndex: 10005, 
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-up"
            style={{ 
              background: 'white', 
              borderRadius: '20px', 
              width: '100%', 
              maxWidth: '440px',
              padding: '28px 24px',
              boxShadow: '0 25px 50px rgba(0,0,0,0.3)',
              position: 'relative',
              boxSizing: 'border-box'
            }}
          >
            <button 
              type="button"
              onClick={() => setWaitlistModalItem(null)}
              style={{ position: 'absolute', top: '16px', right: '16px', background: '#F1F5F9', border: 'none', borderRadius: '50%', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}
            >
              <X size={20} />
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--burgundy)', marginBottom: '14px' }}>
              <div style={{ background: '#FFF1F2', padding: '10px', borderRadius: '12px', color: 'var(--burgundy)' }}>
                <Bell size={26} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 900, color: 'var(--burgundy-dark)' }}>إشعار توفر المخزون</h3>
                <span style={{ fontSize: '0.8rem', color: '#64748B' }}>تسجيل في قائمة الانتظار الأوتوماتيكية</span>
              </div>
            </div>

            <p style={{ fontSize: '0.9rem', color: '#475569', marginBottom: '18px', lineHeight: 1.5, background: '#F8FAFC', padding: '12px', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
              المقاس <strong>({waitlistModalItem.size})</strong> في موديل <strong>{waitlistModalItem.title}</strong> نافذ حالياً في السطوك. سجّل رقمك وسنرسل لك إشعاراً أوتوماتيكياً عبر الواتساب فور توفر هذا المقاس مجدداً! 📲
            </p>

            {waitlistSuccess ? (
              <div style={{ background: '#ECFDF5', border: '1px solid #6EE7B7', color: '#065F46', padding: '18px', borderRadius: '14px', textAlign: 'center', fontWeight: 800, fontSize: '0.95rem', lineHeight: 1.5 }}>
                ✅ تم تسجيل طلبك بنجاح! سنرسل لك إشعاراً على الواتساب فور توفر هذه القطعة مجدداً. جاري إزالتها من السلة...
              </div>
            ) : (
              <form onSubmit={handleWaitlistSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {waitlistError && (
                  <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '10px 14px', borderRadius: '10px', fontSize: '0.85rem', fontWeight: 700 }}>
                    {waitlistError}
                  </div>
                )}

                <div style={{ textAlign: 'right' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                    الاسم واللقب الكامل *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="مثال: ياسر لطرش"
                    value={waitlistName}
                    onChange={(e) => setWaitlistName(e.target.value)}
                    style={{ width: '100%', padding: '12px 16px', borderRadius: '10px', border: '1px solid #CBD5E1', fontSize: '0.95rem', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>

                <div style={{ textAlign: 'right' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                    رقم هاتف الواتساب (WhatsApp) *
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="مثال: 0771335039"
                    value={waitlistPhone}
                    onChange={(e) => setWaitlistPhone(e.target.value)}
                    style={{ width: '100%', padding: '12px 16px', borderRadius: '10px', border: '1px solid #CBD5E1', fontSize: '0.95rem', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>

                <button
                  type="submit"
                  disabled={waitlistLoading}
                  style={{
                    background: 'var(--burgundy)',
                    color: 'white',
                    border: 'none',
                    borderRadius: '12px',
                    padding: '15px',
                    fontSize: '1rem',
                    fontWeight: 900,
                    cursor: waitlistLoading ? 'wait' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    marginTop: '8px',
                    boxShadow: '0 4px 15px rgba(128,0,32,0.3)',
                    transition: 'all 0.2s ease'
                  }}
                >
                  {waitlistLoading ? 'جاري التسجيل...' : 'تأكيد التسجيل وإزالة من السلة ✨'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Delivery Tariffs 58 Wilayas Modal */}
      <DeliveryTariffsModal 
        isOpen={isTariffsModalOpen} 
        onClose={() => setIsTariffsModalOpen(false)} 
      />

      {/* About Us (À propos de nous) Modal */}
      {isAboutModalOpen && (
        <div 
          onClick={() => setIsAboutModalOpen(false)}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(15, 23, 42, 0.75)', 
            backdropFilter: 'blur(6px)',
            zIndex: 10000, 
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-up"
            style={{ 
              background: 'white', 
              borderRadius: '24px', 
              padding: '32px 28px', 
              width: '100%', 
              maxWidth: '520px',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              position: 'relative',
              direction: 'rtl'
            }}
          >
            <button 
              type="button"
              onClick={() => setIsAboutModalOpen(false)}
              style={{ position: 'absolute', top: '20px', left: '20px', background: '#F1F5F9', border: 'none', borderRadius: '50%', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}
            >
              <X size={20} />
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: '#E0F2FE', color: '#0284C7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Sparkles size={26} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: 0 }}>
                  من نحن - À propos de nous ✨
                </h3>
                <span style={{ fontSize: '0.82rem', color: '#64748B' }}>المتجر الأول لملابس النوم الفاخرة بالجزائر</span>
              </div>
            </div>
            <div style={{ fontSize: '0.95rem', color: '#334155', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: '12px', background: '#F8FAFC', padding: '18px', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
              <p style={{ margin: 0 }}>
                مرحباً بكم في متجر <strong>PYJAMA DZ (الشلف)</strong>! نحن متخصصون في تقديم أحدث صيحات البيجامات وملابس النوم الفاخرة بلمسة عصرية وجودة استثنائية.
              </p>
              <p style={{ margin: 0 }}>
                💡 نعتمد على أفضل خامات الساتان والقطن الناعم لضمان الراحة التامة، مع توفير التوصيل السريع والدفع يداً بيد لجميع الولايات 58.
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#166534', fontWeight: 800, background: '#DCFCE7', padding: '10px 14px', borderRadius: '10px', marginTop: '4px' }}>
                <ShieldCheck size={18} /> ثقة ومصداقية 100% مع معاينة الطرد قبل الدفع.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FAQ Modal */}
      {isFaqModalOpen && (
        <div 
          onClick={() => setIsFaqModalOpen(false)}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(15, 23, 42, 0.75)', 
            backdropFilter: 'blur(6px)',
            zIndex: 10000, 
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-up"
            style={{ 
              background: 'white', 
              borderRadius: '24px', 
              padding: '32px 28px', 
              width: '100%', 
              maxWidth: '540px',
              maxHeight: '85vh',
              overflowY: 'auto',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              position: 'relative',
              direction: 'rtl'
            }}
          >
            <button 
              type="button"
              onClick={() => setIsFaqModalOpen(false)}
              style={{ position: 'absolute', top: '20px', left: '20px', background: '#F1F5F9', border: 'none', borderRadius: '50%', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}
            >
              <X size={20} />
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: '#F3E8FF', color: '#8B5CF6', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Bell size={26} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: 0 }}>
                  الأسئلة الشائعة - FAQ ❓
                </h3>
                <span style={{ fontSize: '0.82rem', color: '#64748B' }}>إجابات شاطرة لأكثر استفساراتكم تكراراً</span>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ background: '#F8FAFC', padding: '16px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
                <h4 style={{ margin: '0 0 6px 0', fontSize: '0.98rem', fontWeight: 800, color: '#0F172A' }}>❓ كيف تكتمل عملية الطلب؟</h4>
                <p style={{ margin: 0, fontSize: '0.88rem', color: '#475569', lineHeight: 1.5 }}>اختر منتجك ومقاسك، اضغط على إتمام الطلب، وأدخل الاسم ورقم الهاتف والولاية والبلدية ليتصل بك الموزع فور وصول طردك.</p>
              </div>
              <div style={{ background: '#F8FAFC', padding: '16px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
                <h4 style={{ margin: '0 0 6px 0', fontSize: '0.98rem', fontWeight: 800, color: '#0F172A' }}>⏱️ كم يستغرق مدة التوصيل؟</h4>
                <p style={{ margin: 0, fontSize: '0.88rem', color: '#475569', lineHeight: 1.5 }}>من 24 إلى 48 ساعة للولايات الشمالية، و 3 إلى 5 أيام لولايات الجنوب الكبير.</p>
              </div>
              <div style={{ background: '#F8FAFC', padding: '16px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
                <h4 style={{ margin: '0 0 6px 0', fontSize: '0.98rem', fontWeight: 800, color: '#0F172A' }}>💳 كيف أدفع ثمن الطلب؟</h4>
                <p style={{ margin: 0, fontSize: '0.88rem', color: '#475569', lineHeight: 1.5 }}>الدفع يكون نقداً يداً بيد (Main à main) عند تسلّمك للطرد أمام الموزع أو في مكتب شركة التوصيل.</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Return Policy Modal */}
      {isReturnPolicyModalOpen && (
        <div 
          onClick={() => setIsReturnPolicyModalOpen(false)}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(15, 23, 42, 0.75)', 
            backdropFilter: 'blur(6px)',
            zIndex: 10000, 
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-up"
            style={{ 
              background: 'white', 
              borderRadius: '24px', 
              padding: '32px 28px', 
              width: '100%', 
              maxWidth: '520px',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              position: 'relative',
              direction: 'rtl'
            }}
          >
            <button 
              type="button"
              onClick={() => setIsReturnPolicyModalOpen(false)}
              style={{ position: 'absolute', top: '20px', left: '20px', background: '#F1F5F9', border: 'none', borderRadius: '50%', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}
            >
              <X size={20} />
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: '#D1FAE5', color: '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <ShieldCheck size={26} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: 0 }}>
                  سياسة الإرجاع والتبديل - Politique de Retour 🔄
                </h3>
                <span style={{ fontSize: '0.82rem', color: '#64748B' }}>ضمان حق الزبون وراحة البال 100%</span>
              </div>
            </div>
            <div style={{ fontSize: '0.92rem', color: '#334155', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: '10px', background: '#F8FAFC', padding: '18px', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
              <p style={{ margin: 0 }}>🔄 <strong>مهلة التبديل:</strong> يمكنك طلب تغيير المقاس أو الموديل خلال 3 أيام من استلام الطلب.</p>
              <p style={{ margin: 0 }}>📦 <strong>شرط الحالة:</strong> يجب أن تكون السلعة في حالتها الأصلية غير مستعملة ومع التغليف الكامل.</p>
              <p style={{ margin: 0 }}>🚚 <strong>مصاريف الشحن:</strong> في حال وجود عيب تصنيعي يتحمل المتجر كافة مصاريف التبديل والتوصيل.</p>
            </div>
          </div>
        </div>
      )}

      {/* Privacy Policy Modal */}
      {isPrivacyModalOpen && (
        <div 
          onClick={() => setIsPrivacyModalOpen(false)}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(15, 23, 42, 0.75)', 
            backdropFilter: 'blur(6px)',
            zIndex: 10000, 
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-up"
            style={{ 
              background: 'white', 
              borderRadius: '24px', 
              padding: '32px 28px', 
              width: '100%', 
              maxWidth: '520px',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              position: 'relative',
              direction: 'rtl'
            }}
          >
            <button 
              type="button"
              onClick={() => setIsPrivacyModalOpen(false)}
              style={{ position: 'absolute', top: '20px', left: '20px', background: '#F1F5F9', border: 'none', borderRadius: '50%', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}
            >
              <X size={20} />
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: '#FEF3C7', color: '#D97706', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Lock size={26} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: 0 }}>
                  سياسة الخصوصية - Politique de confidentialité 🔒
                </h3>
                <span style={{ fontSize: '0.82rem', color: '#64748B' }}>حماية معلوماتكم الشخصية بأعلى معايير الأمان</span>
              </div>
            </div>
            <div style={{ fontSize: '0.92rem', color: '#334155', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: '10px', background: '#F8FAFC', padding: '18px', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
              <p style={{ margin: 0 }}>🔐 <strong>سرية البيانات:</strong> نحافظ على سرية بياناتك (الاسم، الهاتف، العنوان) ولا نشاركها إطلاقاً مع أي طرف ثالث باستثناء شركة التوصيل لإيصال طلبك.</p>
              <p style={{ margin: 0 }}>🛡️ <strong>التشفير الأمني:</strong> جميع المعاملات والبيانات مشفرة ومحميّة وفق أعلى الأنظمة والمعايير الأوتوماتيكية.</p>
            </div>
          </div>
        </div>
      )}

      {/* Terms & Conditions Modal */}
      {isTermsModalOpen && (
        <div 
          onClick={() => setIsTermsModalOpen(false)}
          style={{ 
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
            background: 'rgba(15, 23, 42, 0.75)', 
            backdropFilter: 'blur(6px)',
            zIndex: 10000, 
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-up"
            style={{ 
              background: 'white', 
              borderRadius: '24px', 
              padding: '32px 28px', 
              width: '100%', 
              maxWidth: '520px',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              position: 'relative',
              direction: 'rtl'
            }}
          >
            <button 
              type="button"
              onClick={() => setIsTermsModalOpen(false)}
              style={{ position: 'absolute', top: '20px', left: '20px', background: '#F1F5F9', border: 'none', borderRadius: '50%', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}
            >
              <X size={20} />
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: '#EFF6FF', color: '#2563EB', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CheckCircle2 size={26} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 900, color: 'var(--burgundy-dark)', margin: 0 }}>
                  الشروط والأحكام - Termes & Conditions 📜
                </h3>
                <span style={{ fontSize: '0.82rem', color: '#64748B' }}>قواعد المعاملة والخدمة في متجرنا</span>
              </div>
            </div>
            <div style={{ fontSize: '0.92rem', color: '#334155', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: '10px', background: '#F8FAFC', padding: '18px', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
              <p style={{ margin: 0 }}>📝 <strong>تأكيد الطلب:</strong> بمجرد إدخال معلوماتك وتأكيد الطلب، يتصل بك موظف خدمة الزبائن لتأكيد الموديل والمقاس وموعد التوصيل.</p>
              <p style={{ margin: 0 }}>🚚 <strong>الاستلام والدفع:</strong> يتم دفع المبلغ نقداً للموزع فور استلامك للطرد متاح للمعاينة.</p>
            </div>
          </div>
        </div>
      )}
      {/* MOBILE SIDEBAR OVERLAY & DRAWER (CONFISERIEDUBONHEUR STYLE) */}
      <div 
        className={`mobile-sidebar-overlay ${isMobileMenuOpen ? 'active' : ''}`}
        onClick={() => setIsMobileMenuOpen(false)}
      />

      <div className={`mobile-sidebar-drawer ${isMobileMenuOpen ? 'active' : ''}`}>
        {/* Drawer Top Header */}
        <div className="mobile-drawer-top-bar">
          <div className="mobile-drawer-brand">
            <img src="/favicon.svg?v=4" alt="Logo" style={{ width: '28px', height: '28px', borderRadius: '50%' }} />
            <span>{storeNameDisplay || 'PYJAMA DZ'}</span>
          </div>
          <button 
            type="button" 
            className="mobile-drawer-close-btn"
            onClick={() => setIsMobileMenuOpen(false)}
          >
            <X size={20} />
          </button>
        </div>

        {/* Dual Tabs Header */}
        <div className="mobile-drawer-tabs">
          <button 
            type="button" 
            className={`mobile-drawer-tab-btn ${mobileMenuTab === 'categories' ? 'active' : ''}`}
            onClick={() => setMobileMenuTab('categories')}
          >
            CATÉGORIES
          </button>
          <button 
            type="button" 
            className={`mobile-drawer-tab-btn ${mobileMenuTab === 'menu' ? 'active' : ''}`}
            onClick={() => setMobileMenuTab('menu')}
          >
            MENU
          </button>
        </div>

        {/* Drawer Scrollable Content */}
        <div className="mobile-drawer-content">
          {mobileMenuTab === 'categories' ? (
            visibleCategoriesList.map(cat => {
              const isSelected = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`mobile-drawer-item ${isSelected ? 'active' : ''}`}
                  onClick={() => {
                    closeMobileMenuForNavigation();
                    setSelectedCategory(cat.id);
                    setCategoryOrigin('shop');
                    setActivePage('shop');
                    setVisibleProductCount(12);
                    setSearchQuery('');
                    setTempSearchQuery('');
                    setActiveDetailProduct(null);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  <div className="mobile-drawer-item-left" style={{ display: 'flex', alignItems: 'center', gap: '8px', direction: 'ltr', textAlign: 'left' }}>
                    <span style={{ color: 'inherit', fontWeight: 800, flexShrink: 0 }}>-</span>
                    <span style={{ direction: 'ltr', textAlign: 'left' }}>
                      {(() => {
                        let t = (cat.title || '').replace(/^[\s\-_*•]+/, '').trim();
                        if (t === 'الأكثر مبيعاً (HOT SALE)' || t === '(HOT SALE) الأكثر مبيعاً') {
                          return 'HOT SALE / الأكثر مبيعاً';
                        }
                        return t;
                      })()}
                    </span>
                    {cat.badge && <span className="mobile-drawer-badge">{cat.badge}</span>}
                  </div>
                  <ChevronRight size={18} color="#94A3B8" />
                </button>
              );
            })
          ) : (
            <>
              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  closeMobileMenuForNavigation();
                  setActivePage(null);
                  setSelectedCategory('all');
                  setSearchQuery('');
                  setTempSearchQuery('');
                  setActiveDetailProduct(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span>- ACCUEIL / الرئيسية</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  closeMobileMenuForNavigation();
                  setActivePage('shop');
                  setSelectedCategory('all');
                  setVisibleProductCount(12);
                  setSearchQuery('');
                  setTempSearchQuery('');
                  setActiveDetailProduct(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span>- BOUTIQUE / المتجر والتشكيلات</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>


              {/* Information Links */}
              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  closeMobileMenuForNavigation();
                  setActivePage('about');
                  setActiveDetailProduct(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span>- À PROPOS DE NOUS / من نحن</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  closeMobileMenuForNavigation();
                  setActivePage('tariffs');
                  setActiveDetailProduct(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span>- TARIFS DE LIVRAISON / أسعار التوصيل</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={scrollToFaqSection}
              >
                <div className="mobile-drawer-item-left">
                  <span>- FAQ / الأسئلة الشائعة</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setIsReturnModalOpen(true);
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span>- POLITIQUE DE RETOUR / سياسة الإرجاع</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  closeMobileMenuForNavigation();
                  setActivePage('privacy');
                  setActiveDetailProduct(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span>- POLITIQUE DE CONFIDENTIALITÉ / الخصوصية</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  closeMobileMenuForNavigation();
                  setActivePage('terms');
                  setActiveDetailProduct(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span>- TERMES & CONDITIONS / الشروط والأحكام</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setIsPhoneModalOpen(true);
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span>- NOUS CONTACTEZ / تواصل معنا وموقع المحل</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  menuBackPushedRef.current = false;
                  setIsMobileMenuOpen(false);
                  setIsExchangeModalOpen(true);
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span style={{ color: '#DC2626', fontWeight: 800 }}>- DEMANDE D'ÉCHANGE / طلب استبدال منتج</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  menuBackPushedRef.current = false;
                  setIsMobileMenuOpen(false);
                  setIsReturnModalOpen(true);
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span style={{ color: '#DC2626', fontWeight: 800 }}>- DEMANDE DE RETOUR / طلب استرجاع واسترداد المبلغ</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>

              <button 
                type="button"
                className="mobile-drawer-item"
                onClick={() => {
                  menuBackPushedRef.current = false;
                  setIsMobileMenuOpen(false);
                  setIsReclamationOpen(true);
                }}
              >
                <div className="mobile-drawer-item-left">
                  <span style={{ color: '#DC2626', fontWeight: 800 }}>- RECLAMATIONS / قسم الشكاوى والملاحظات</span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* STICKY BOTTOM NAVIGATION BAR (CONFISERIEDUBONHEUR STYLE - MOBILE ONLY) */}
      <div className="mobile-bottom-nav">
        {/* 1. Accueil */}
        <button 
          type="button"
          className={`mobile-bottom-nav-item ${selectedCategory === 'all' && !searchQuery ? 'active' : ''}`}
          onClick={() => {
            if (isCartOpen) closeCartDrawer();
            setIsMobileMenuOpen(false);
            setActivePage(null);
            setSelectedCategory('all');
            setSearchQuery('');
            setTempSearchQuery('');
            setActiveDetailProduct(null);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <Home size={20} />
          <span>Accueil</span>
        </button>

        {/* 2. Catégories */}
        <button 
          type="button"
          className="mobile-bottom-nav-item"
          onClick={() => {
            if (isCartOpen) closeCartDrawer();
            setMobileMenuTab('categories');
            setIsMobileMenuOpen(true);
          }}
        >
          <Grid size={20} />
          <span>Catégories</span>
        </button>



        {/* 4. Recherche */}
        <button 
          type="button"
          className={`mobile-bottom-nav-item ${isBottomSearchOpen ? 'active' : ''}`}
          onClick={() => {
            if (isCartOpen) closeCartDrawer();
            setIsBottomSearchOpen(prev => !prev);
          }}
        >
          <Search size={20} />
          <span>Recherche</span>
        </button>

        {/* 5. Compte / حسابي */}
        <button 
          type="button"
          className="mobile-bottom-nav-item"
          onClick={() => {
            if (isCartOpen) closeCartDrawer();
            if (currentCustomer) {
              setIsCustomerDashboardOpen(true);
            } else {
              setIsAuthModalOpen(true);
            }
          }}
          style={{ position: 'relative' }}
        >
          <User size={20} color={currentCustomer ? "#BE123C" : "currentColor"} />
          <span>{currentCustomer ? 'حسابي' : 'Compte'}</span>
          {currentCustomer && (
            <span style={{ position: 'absolute', top: '4px', right: '18px', width: '8px', height: '8px', background: '#25D366', borderRadius: '50%', border: '2px solid white' }} />
          )}
        </button>
      </div>

      {/* MOBILE BOTTOM SEARCH OVERLAY MODAL (CONFISERIEDUBONHEUR STYLE) */}
      {isBottomSearchOpen && (
        <div className="mobile-bottom-search-modal animate-fade-up">
          <form 
            className="mobile-bottom-search-form"
            onSubmit={(e) => {
              e.preventDefault();
              executeSearch();
              setIsBottomSearchOpen(false);
            }}
          >
            <div className="mobile-bottom-search-input-wrapper">
              <input 
                type="text"
                className="mobile-bottom-search-input"
                placeholder="Rechercher un produit..."
                value={tempSearchQuery}
                onChange={(e) => setTempSearchQuery(e.target.value)}
                autoFocus
              />

              {/* Live Autocomplete Results Card inside Bottom Search */}
              {tempSearchQuery.trim().length > 0 && (
                <div className="search-autocomplete-card" style={{ bottom: '100%', top: 'auto', marginBottom: '10px' }}>
                  {liveSearchResults.length === 0 ? (
                    <div style={{ padding: '16px', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                      عذراً، لم نجد أي منتج يطابق "{tempSearchQuery}"
                    </div>
                  ) : (
                    <>
                      <div className="search-autocomplete-grid">
                        {liveSearchResults.slice(0, 6).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className="search-autocomplete-item"
                            onClick={() => {
                              setActiveDetailProduct(item);
                              setIsBottomSearchOpen(false);
                            }}
                          >
                            <img 
                              src={(item.images && item.images[0]) || item.image || '/favicon.svg'} 
                              alt={item.title} 
                              className="search-autocomplete-img" 
                            />
                            <div className="search-autocomplete-details">
                              <h4 className="search-autocomplete-title">{item.title}</h4>
                              <span className="search-autocomplete-price" style={{ direction: 'ltr' }}>
                                {formatPrice(item.price)} DA
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="search-all-results-btn"
                        onClick={() => {
                          executeSearch();
                          setIsBottomSearchOpen(false);
                        }}
                      >
                        🔍 إظهار جميع النتائج ({liveSearchResults.length}) / TOUS LES RÉSULTATS
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <button 
              type="submit" 
              className="mobile-bottom-search-submit-btn"
              title="Rechercher"
            >
              <Search size={20} />
            </button>

            <button 
              type="button" 
              className="mobile-bottom-search-close-btn"
              onClick={() => setIsBottomSearchOpen(false)}
              title="Fermer"
            >
              <X size={18} />
            </button>
          </form>
        </div>
      )}

      {/* DELIVERY TARIFFS MODAL (58 WILAYAS CHLEF DEPARTURE) */}
      <DeliveryTariffsModal isOpen={isTariffsModalOpen} onClose={() => setIsTariffsModalOpen(false)} />

      {/* PRODUCT EXCHANGE & RETURN MODAL (طلب استبدال واسترجاع) */}
      <ExchangeModal
        isOpen={isExchangeModalOpen || isReturnModalOpen}
        initialMode={isReturnModalOpen ? 'retour' : 'exchange'}
        onClose={() => {
          setIsExchangeModalOpen(false);
          setIsReturnModalOpen(false);
        }}
        products={products}
        categories={categoriesList}
        settings={settings}
        currentCustomer={currentCustomer}
        onOpenAuth={() => {
          setIsExchangeModalOpen(false);
          setIsReturnModalOpen(false);
          setIsAuthModalOpen(true);
        }}
        onPlaceOrder={onPlaceOrder}
        showToast={showToast}
      />

    </>
  );
}
