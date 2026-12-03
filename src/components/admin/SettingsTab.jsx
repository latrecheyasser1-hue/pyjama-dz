import React, { useState, useEffect } from 'react';
import { KeyRound, Lock, Save, Globe, Plus, Trash2, Truck, RefreshCw, ShieldCheck, Video, Upload, ExternalLink, ArrowUp, ArrowDown } from 'lucide-react';
import { showToast } from '../../utils/toast';
import { uploadReelVideoToR2 } from '../../services/imageService';

export default function SettingsTab({ settings, onUpdateSettings, currentPin, onChangePin }) {
  // PIN change state
  const [oldPinInput, setOldPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinMessage, setPinMessage] = useState(null);

  const parsePhones = (val) => {
    if (Array.isArray(val) && val.length > 0) return val.map(v => String(v).trim()).filter(Boolean);
    if (typeof val === 'string' && val.trim()) {
      return val.split(/[-,\/]/).map(s => s.trim()).filter(Boolean);
    }
    return ['0555123456'];
  };

  // General settings state
  const [instaUrl, setInstaUrl] = useState(settings?.instagramUrl ?? 'https://www.instagram.com/pyjama_dz');
  const [fbUrl, setFbUrl] = useState(settings?.facebookUrl ?? settings?.facebook ?? 'https://www.facebook.com/pyjama_dz');
  const [tiktokUrl, setTiktokUrl] = useState(settings?.tiktokUrl ?? settings?.tiktok ?? 'https://www.tiktok.com/@pyjama_dz');
  const [whatsapp, setWhatsapp] = useState(settings?.whatsapp ?? '');
  const [whatsappBoutiqueManager, setWhatsappBoutiqueManager] = useState(settings?.whatsappBoutiqueManager ?? '');
  const [whatsappLivraisonManager, setWhatsappLivraisonManager] = useState(settings?.whatsappLivraisonManager ?? '');
  const [whatsappEmballageManager, setWhatsappEmballageManager] = useState(settings?.whatsappEmballageManager ?? '');
  const [phoneList, setPhoneList] = useState(() => parsePhones(settings?.phoneOrders));
  const [address, setAddress] = useState(settings?.address ?? 'Chlef, Algérie');
  const [googleMapsUrl, setGoogleMapsUrl] = useState(settings?.googleMapsUrl || settings?.googleMaps || '');
  const [storeName, setStoreName] = useState((settings?.storeName ?? 'Pyjama DZ').replace(/\s*-\s*Luxury\s*Homewear/i, '').trim());
  const [savedSuccess, setSavedSuccess] = useState(false);

  // Cashier PIN state
  const [cashierPinInput, setCashierPinInput] = useState(() => settings?.cashierPin ?? '123456');
  const [cashierSuccess, setCashierSuccess] = useState(false);

  // Shipping API Keys state
  const [yalidineApiId, setYalidineApiId] = useState(settings?.yalidine_api_id ?? '');
  const [yalidineApiToken, setYalidineApiToken] = useState(settings?.yalidine_api_token ?? '');
  const [zrExpressApiKey, setZrExpressApiKey] = useState(settings?.zr_express_api_key ?? settings?.zr_express_token ?? '');
  const [shippingSavedSuccess, setShippingSavedSuccess] = useState(false);
  const [isSyncingTracking, setIsSyncingTracking] = useState(false);

  const parseReelsList = (raw) => {
    if (!raw) return [];
    let arr = raw;
    if (typeof raw === 'string') {
      try { arr = JSON.parse(raw); } catch { arr = []; }
    }
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(it => it && typeof it === 'object')
      .map((it, idx) => ({
        id: it.id || `reel_${idx}_${Date.now()}`,
        videoUrl: String(it.videoUrl || '').trim(),
        instagramUrl: String(it.instagramUrl || '').trim(),
        caption: String(it.caption || '').trim()
      }));
  };

  // Instagram Reels Showcase state
  const [reelsList, setReelsList] = useState(() => parseReelsList(settings?.instagram_reels));
  const [uploadingReelId, setUploadingReelId] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [reelsSavedSuccess, setReelsSavedSuccess] = useState(false);

  const [isInitialized, setIsInitialized] = useState(false);

  useEffect(() => {
    if (settings && !isInitialized) {
      if (settings.instagramUrl !== undefined) setInstaUrl(settings.instagramUrl ?? '');
      if (settings.facebookUrl !== undefined || settings.facebook !== undefined) setFbUrl(settings.facebookUrl ?? settings.facebook ?? '');
      if (settings.tiktokUrl !== undefined || settings.tiktok !== undefined) setTiktokUrl(settings.tiktokUrl ?? settings.tiktok ?? '');
      if (settings.whatsapp !== undefined) setWhatsapp(settings.whatsapp ?? '');
      if (settings.whatsappBoutiqueManager !== undefined) setWhatsappBoutiqueManager(settings.whatsappBoutiqueManager ?? '');
      if (settings.whatsappLivraisonManager !== undefined) setWhatsappLivraisonManager(settings.whatsappLivraisonManager ?? '');
      if (settings.whatsappEmballageManager !== undefined) setWhatsappEmballageManager(settings.whatsappEmballageManager ?? '');
      if (settings.phoneOrders !== undefined) setPhoneList(parsePhones(settings.phoneOrders));
      if (settings.address !== undefined) setAddress(settings.address ?? '');
      if (settings.googleMapsUrl || settings.googleMaps) setGoogleMapsUrl(settings.googleMapsUrl || settings.googleMaps || '');
      if (settings.storeName !== undefined) setStoreName((settings.storeName ?? '').replace(/\s*-\s*Luxury\s*Homewear/i, '').trim());
      if (settings.cashierPin !== undefined) setCashierPinInput(settings.cashierPin ?? '123456');
      if (settings.yalidine_api_id !== undefined) setYalidineApiId(settings.yalidine_api_id ?? '');
      if (settings.yalidine_api_token !== undefined) setYalidineApiToken(settings.yalidine_api_token ?? '');
      if (settings.zr_express_api_key !== undefined || settings.zr_express_token !== undefined) setZrExpressApiKey(settings.zr_express_api_key ?? settings.zr_express_token ?? '');
      if (settings.instagram_reels !== undefined) setReelsList(parseReelsList(settings.instagram_reels));
      setIsInitialized(true);
    }
  }, [settings, isInitialized]);

    const handlePinChangeSubmit = (e) => {
    e.preventDefault();
    setPinMessage(null);

    if (oldPinInput !== currentPin) {
      setPinMessage({ type: 'error', text: '❌ الكود القديم غير صحيح (Ancien code PIN incorrect) !' });
      return;
    }
    if (newPinInput.length < 4 || newPinInput.length > 6) {
      setPinMessage({ type: 'error', text: '⚠️ الكود الجديد يجب أن يتكون من 4 إلى 6 أرقام.' });
      return;
    }
    if (newPinInput !== confirmPinInput) {
      setPinMessage({ type: 'error', text: '⚠️ الكود الجديد غير متطابق في الخانتين.' });
      return;
    }

    onChangePin(newPinInput);
    setPinMessage({ type: 'success', text: `✅ تم تغيير رمز الدخول بنجاح إلى: ${newPinInput}` });
    setOldPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
  };

  const handleSaveGeneral = (e) => {
    e.preventDefault();
    const cleanPhones = phoneList.map(p => p.trim()).filter(Boolean);
    const finalPhones = cleanPhones.length > 0 ? cleanPhones : ['0555123456'];
    onUpdateSettings({
      ...settings,
      instagramUrl: instaUrl,
      facebookUrl: fbUrl,
      facebook: fbUrl,
      tiktokUrl: tiktokUrl,
      tiktok: tiktokUrl,
      googleMapsUrl,
      googleMaps: googleMapsUrl,
      whatsapp,
      whatsappBoutiqueManager,
      whatsappLivraisonManager,
      whatsappEmballageManager,
      phoneOrders: finalPhones,
      address,
      storeName
    });
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
  };

  const handleSaveCashierPin = (e) => {
    e.preventDefault();
    const cleanPin = cashierPinInput.trim();
    if (cleanPin.length !== 6 || !/^\d+$/.test(cleanPin)) {
      alert('⚠️ كود دخول الكاشير يجب أن يتكون من 6 أرقام بالضبط (Ex: 123456).');
      return;
    }
    onUpdateSettings({
      ...settings,
      cashierPin: cleanPin
    });
    setCashierSuccess(true);
    setTimeout(() => setCashierSuccess(false), 3000);
  };

  const handleSaveShippingApis = (e) => {
    e.preventDefault();
    onUpdateSettings({
      ...settings,
      yalidine_api_id: yalidineApiId.trim(),
      yalidine_api_token: yalidineApiToken.trim(),
      zr_express_api_key: zrExpressApiKey.trim(),
      zr_express_token: zrExpressApiKey.trim()
    });
    setShippingSavedSuccess(true);
    setTimeout(() => setShippingSavedSuccess(false), 3000);
  };

  const handleManualSyncTracking = async () => {
    setIsSyncingTracking(true);
    try {
      const res = await fetch('/api/track-shipments', { headers: { 'x-admin-token': import.meta.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3' } });
      const data = await res.json();
      if (data.success) {
        alert(`✅ تمت المزامنة بنجاح!\n• عدد الطرود المفحوصة: ${data.activeOrdersChecked}\n• عدد الطرود المحدثة: ${data.ordersUpdated}\n• عدد الإشعارات المرسلة للزبائن: ${data.notificationsSent} إشعار 📦✨`);
      } else {
        alert(`⚠️ تنبيه: ${data.message || 'حدث خطأ أثناء المزامنة'}`);
      }
    } catch (err) {
      console.error('Error syncing tracking:', err);
      alert('حدث خطأ تقني أثناء الاتصال بشركات التوصيل.');
    } finally {
      setIsSyncingTracking(false);
    }
  };

  const handleAddEmptyReel = () => {
    const newId = `reel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setReelsList(prev => [
      ...prev,
      {
        id: newId,
        videoUrl: '',
        instagramUrl: instaUrl || 'https://www.instagram.com/pyjama_dz',
        caption: ''
      }
    ]);
  };

  const handleReelFieldChange = (id, field, value) => {
    setReelsList(prev => prev.map(r => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const handleMoveReel = (index, direction) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= reelsList.length) return;
    const copy = [...reelsList];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    setReelsList(copy);
  };

  const handleRemoveReel = (id) => {
    setReelsList(prev => prev.filter(r => r.id !== id));
  };

  const handleUploadReelFile = async (reelId, file) => {
    if (!file) return;
    setUploadingReelId(reelId);
    setUploadProgress(5);
    try {
      const uploadedUrl = await uploadReelVideoToR2(file, (pct) => setUploadProgress(pct));
      setReelsList(prev => {
        const updated = prev.map(r => (r.id === reelId ? { ...r, videoUrl: uploadedUrl } : r));
        const validToPersist = updated.filter(r => r.videoUrl && r.videoUrl.startsWith('http'));
        onUpdateSettings({
          ...settings,
          instagram_reels: validToPersist
        });
        return updated;
      });
      showToast('✅ تم رفع الفيديو إلى Cloudflare R2 وحفظه بنجاح!', 'success');
    } catch (err) {
      console.error('Reel upload error:', err);
      showToast(`⚠️ ${err.message || 'حدث خطأ أثناء رفع الفيديو'}`, 'error');
    } finally {
      setUploadingReelId(null);
      setUploadProgress(0);
    }
  };

  const handleSaveReels = (e) => {
    e.preventDefault();
    const cleaned = reelsList
      .map(r => ({
        id: r.id,
        videoUrl: String(r.videoUrl || '').trim(),
        instagramUrl: String(r.instagramUrl || instaUrl || 'https://www.instagram.com/pyjama_dz').trim(),
        caption: String(r.caption || '').trim()
      }))
      .filter(r => r.videoUrl.startsWith('http://') || r.videoUrl.startsWith('https://'));

    onUpdateSettings({
      ...settings,
      instagram_reels: cleaned
    });
    setReelsList(cleaned);
    setReelsSavedSuccess(true);
    showToast('✅ تم حفظ فيديوهات Instagram Reels بنجاح!', 'success');
    setTimeout(() => setReelsSavedSuccess(false), 3000);
  };

  return (
    <div className="animate-fade-up" style={{ paddingBottom: '64px' }}>
      <div style={{ marginBottom: 24 }}>
        <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--burgundy-dark)' }}>
          ⚙️ إعدادات المتجر والأقسام (Paramètres & Catégories)
        </h2>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
          Gérez vos catégories de produits Mazyoud, votre code secret PIN et vos liens de réseaux sociaux.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', marginBottom: '24px' }}>
        {/* Security PIN Change Card */}
        <div style={{ background: 'white', padding: '24px', borderRadius: '16px', border: '1px solid var(--border-light)', boxShadow: 'var(--shadow-sm)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
            <div style={{ background: '#FFEBEE', padding: 10, borderRadius: 12, color: '#C62828' }}>
              <KeyRound size={22} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--burgundy)' }}>تغيير رمز الدخول السري (Code PIN)</h3>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>يجب إدخال الرمز القديم للتأكد من هويتك</span>
            </div>
          </div>

          <form onSubmit={handlePinChangeSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div className="form-group">
              <label className="form-label">الرمز السري الحالي (Ancien PIN) *</label>
              <input 
                type="text" 
                required 
                value={oldPinInput} 
                onChange={(e) => setOldPinInput(e.target.value)} 
                className="form-input" 
                placeholder="****" 
              />
            </div>
            <div className="form-group">
              <label className="form-label">الرمز السري الجديد (Nouveau PIN) *</label>
              <input 
                type="password" 
                required 
                value={newPinInput} 
                onChange={(e) => setNewPinInput(e.target.value)} 
                className="form-input" 
                placeholder="من 4 إلى 6 أرقام" 
              />
            </div>
            <div className="form-group">
              <label className="form-label">تأكيد الرمز السري الجديد (Confirmer PIN) *</label>
              <input 
                type="password" 
                required 
                value={confirmPinInput} 
                onChange={(e) => setConfirmPinInput(e.target.value)} 
                className="form-input" 
                placeholder="أعد كتابة الرمز السري" 
              />
            </div>

            {pinMessage && (
              <div style={{ 
                padding: '12px', 
                borderRadius: '8px', 
                fontSize: '0.85rem', 
                fontWeight: 700, 
                background: pinMessage.type === 'error' ? '#FFEBEE' : '#E8F5E9', 
                color: pinMessage.type === 'error' ? '#C62828' : '#2E7D32', 
                border: `1px solid ${pinMessage.type === 'error' ? '#FFCDD2' : '#C8E6C9'}` 
              }}>
                {pinMessage.text}
              </div>
            )}

            <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', padding: '12px' }}>
              <Save size={16} />
              <span>تحديث رمز الدخول السري</span>
            </button>
          </form>
        </div>

        {/* Store Contacts & Social Links Card */}
        <div style={{ background: 'white', padding: '24px', borderRadius: '16px', border: '1px solid var(--border-light)', boxShadow: 'var(--shadow-sm)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
            <div style={{ background: 'var(--rose-light)', padding: 10, borderRadius: 12, color: 'var(--burgundy)' }}>
              <Globe size={22} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--burgundy)' }}>معلومات المتجر وشبكات التواصل</h3>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>تظهر مباشرة في واجهة الزبائن في الأسفل</span>
            </div>
          </div>

          <form onSubmit={handleSaveGeneral} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div className="form-group">
              <label className="form-label">إسم المتجر (Nom de la Boutique)</label>
              <input type="text" value={storeName} onChange={(e) => setStoreName(e.target.value)} className="form-input" />
            </div>
            <div className="form-group">
              <label className="form-label">رابط الإنستغرام (Instagram URL)</label>
              <input type="text" value={instaUrl} onChange={(e) => setInstaUrl(e.target.value)} className="form-input" placeholder="https://www.instagram.com/pyjama_dz" />
            </div>
            <div className="form-group">
              <label className="form-label">رابط الفيسبوك (Facebook URL)</label>
              <input type="text" value={fbUrl} onChange={(e) => setFbUrl(e.target.value)} className="form-input" placeholder="https://www.facebook.com/pyjama_dz" />
            </div>
            <div className="form-group">
              <label className="form-label">رابط تيك توك (TikTok URL)</label>
              <input type="text" value={tiktokUrl} onChange={(e) => setTiktokUrl(e.target.value)} className="form-input" placeholder="https://www.tiktok.com/@pyjama_dz" />
            </div>

            <div className="form-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label className="form-label" style={{ margin: 0 }}>رقم أو أرقام الطلبيات الهاتفية (Téléphones)</label>
                <button 
                  type="button"
                  onClick={() => setPhoneList([...phoneList, ''])}
                  style={{ background: '#E8F5E9', color: '#2E7D32', border: '1px solid #C8E6C9', padding: '6px 12px', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', transition: 'all 0.2s' }}
                >
                  <Plus size={14} /> إضافة رقم آخر
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {phoneList.map((num, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input 
                      type="text" 
                      value={num} 
                      onChange={(e) => {
                        const newList = [...phoneList];
                        newList[idx] = e.target.value;
                        setPhoneList(newList);
                      }} 
                      className="form-input" 
                      style={{ flex: 1 }}
                      placeholder={`رقم الهاتف ${idx + 1} (Ex: 0555123456)`}
                    />
                    {phoneList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setPhoneList(phoneList.filter((_, i) => i !== idx))}
                        style={{ background: '#FFEBEE', color: '#C62828', border: '1px solid #FFCDD2', width: '42px', height: '42px', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transition: 'all 0.2s' }}
                        title="حذف هذا الرقم"
                      >
                        <Trash2 size={18} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">رقم الواتساب (WhatsApp Direct)</label>
              <input type="text" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} className="form-input" />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div className="form-group">
                <label className="form-label">📱 رقم مسؤول سطوك المحل (Boutique Stock Manager)</label>
                <input type="text" value={whatsappBoutiqueManager} onChange={(e) => setWhatsappBoutiqueManager(e.target.value)} className="form-input" placeholder="اختياري - اتركه فارغاً لتعطيل التنبيهات" />
              </div>
              <div className="form-group">
                <label className="form-label">📦 رقم مسؤول سطوك التوصيل (Livraison Stock Manager)</label>
                <input type="text" value={whatsappLivraisonManager} onChange={(e) => setWhatsappLivraisonManager(e.target.value)} className="form-input" placeholder="اختياري - اتركه فارغاً لتعطيل التنبيهات" />
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">⚠️ رقم مسؤول التغليف لاستقبال تنبيهات الإلغاء (Emballage Alert Manager)</label>
              <input type="text" value={whatsappEmballageManager} onChange={(e) => setWhatsappEmballageManager(e.target.value)} className="form-input" placeholder="اختياري - اتركه فارغاً لتعطيل التنبيهات" />
            </div>
            <div className="form-group">
              <label className="form-label">العنوان والمناطق (Adresse & Localisation)</label>
              <input type="text" value={address} onChange={(e) => setAddress(e.target.value)} className="form-input" />
            </div>

            <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', padding: '12px' }}>
              <Save size={16} />
              <span>{savedSuccess ? "✅ تم حفظ التعديلات بنجاح !" : "💾 حفظ معلومات المتجر"}</span>
            </button>
          </form>
        </div>
      </div>

      {/* Cashier PIN Management Card */}
      <div style={{ background: 'white', padding: '28px', borderRadius: '16px', border: '1px solid var(--border-light)', boxShadow: 'var(--shadow-sm)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', marginBottom: '20px', borderBottom: '2px solid #F1F5F9', paddingBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ background: '#E0F2FE', padding: 12, borderRadius: 12, color: '#0284C7', border: '1px solid #BAE6FD' }}>
              <Lock size={24} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1E293B', margin: 0 }}>🧑‍💼 إدارة دخول الكاشير والعمال (POS Caissier)</h3>
              <span style={{ fontSize: '0.85rem', color: '#64748B' }}>الرمز السري الخاص بالعمال للدخول إلى واجهة الكاشير المبسطة</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button
              type="button"
              onClick={() => {
                window.open('/cashier', '_blank');
              }}
              style={{ background: '#F1F5F9', color: '#0F172A', border: '1px solid #CBD5E1', padding: '10px 18px', borderRadius: '10px', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s' }}
            >
              🚀 فتح صفحة الكاشير (POS)
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveCashierPin} style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '450px' }}>
          <div className="form-group">
            <label className="form-label">كود دخول الكاشير (Code PIN Caissier) *</label>
            <input 
              type="text" 
              required 
              value={cashierPinInput} 
              onChange={(e) => setCashierPinInput(e.target.value)} 
              className="form-input" 
              placeholder="Ex: 123456 أو 000000" 
              maxLength={6}
              style={{ fontSize: '1.1rem', fontWeight: 800, letterSpacing: '2px' }}
            />
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '4px' }}>يستخدم العمال هذا الكود (6 أرقام) للدخول إلى شاشة البيع المباشر دون الوصول إلى الإعدادات أو الأرباح.</span>
          </div>

          <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', padding: '12px', width: 'fit-content' }}>
            <Save size={16} />
            <span>{cashierSuccess ? "✅ تم حفظ كود الكاشير بنجاح !" : "💾 حفظ كود الكاشير"}</span>
          </button>
        </form>
      </div>

      {/* Shipping Automations & API Credentials Card */}
      <div style={{ background: 'white', padding: '28px', borderRadius: '16px', border: '1px solid var(--border-light)', boxShadow: 'var(--shadow-sm)', marginTop: '24px' }}>
        <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '10px', padding: '10px 14px', marginBottom: '16px', fontSize: '0.85rem', fontWeight: 700, color: '#065F46' }}>
          📊 ربط Google Sheet (PYJAMA DZ / OCTOMATIC) مفعل تلقائياً: كل طلبية جديدة أو غير مكتملة تُرسل فوراً في سطر واحد منظم إلى جدول Google Sheet.
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', marginBottom: '20px', borderBottom: '2px solid #F1F5F9', paddingBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ background: '#ECFDF5', padding: 12, borderRadius: 12, color: '#059669', border: '1px solid #A7F3D0' }}>
              <Truck size={24} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1E293B', margin: 0 }}>🚚 أوتوميشن تتبع الطرود وشركات التوصيل (Yalidine & ZR Express)</h3>
              <span style={{ fontSize: '0.85rem', color: '#64748B' }}>نظام تتبع حالة الطرود الآلي وإرسال تنبيهات وصول المكتب وخروج الموزع وتفادي الروتور (Anti-Retour)</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button
              type="button"
              onClick={handleManualSyncTracking}
              disabled={isSyncingTracking}
              style={{ background: '#059669', color: 'white', border: 'none', padding: '10px 18px', borderRadius: '10px', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s', opacity: isSyncingTracking ? 0.7 : 1 }}
            >
              <RefreshCw size={16} className={isSyncingTracking ? 'animate-spin' : ''} />
              <span>{isSyncingTracking ? '⏳ جاري فحص الطرود...' : '🔄 فحص ومزامنة الطرود الآن'}</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveShippingApis} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
            {/* Yalidine */}
            <div style={{ background: '#F8FAFC', padding: '18px', borderRadius: '12px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '1.1rem' }}>🟡</span>
                <strong style={{ fontSize: '1rem', color: '#0F172A' }}>إعدادات Yalidine API</strong>
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '0.85rem' }}>Yalidine API ID (Identifiant)</label>
                <input 
                  type="text" 
                  value={yalidineApiId} 
                  onChange={(e) => setYalidineApiId(e.target.value)} 
                  className="form-input" 
                  placeholder="Ex: 84920194829" 
                  style={{ background: 'white' }}
                />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '0.85rem' }}>Yalidine API Token (Clé secrète)</label>
                <input 
                  type="password" 
                  value={yalidineApiToken} 
                  onChange={(e) => setYalidineApiToken(e.target.value)} 
                  className="form-input" 
                  placeholder="Ex: yali_sec_xxxxxxxxxxxx" 
                  style={{ background: 'white' }}
                />
              </div>
            </div>

            {/* ZR Express */}
            <div style={{ background: '#F8FAFC', padding: '18px', borderRadius: '12px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '1.1rem' }}>🔴</span>
                <strong style={{ fontSize: '1rem', color: '#0F172A' }}>إعدادات ZR Express API</strong>
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '0.85rem' }}>ZR Express API Key / Token</label>
                <input 
                  type="password" 
                  value={zrExpressApiKey} 
                  onChange={(e) => setZrExpressApiKey(e.target.value)} 
                  className="form-input" 
                  placeholder="Ex: zr_token_xxxxxxxxxxxx" 
                  style={{ background: 'white' }}
                />
              </div>
              <span style={{ fontSize: '0.78rem', color: '#64748B' }}>
                💡 بمجرد إدخال مفاتيح الربط، سيتعرف السيستم على الطرود تلقائياً ويبعث رسائل الواتساب الذكية للزبائن في اللحظة المناسبة.
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-start', marginTop: '8px' }}>
            <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', padding: '12px 24px', width: 'fit-content' }}>
              <Save size={16} />
              <span>{shippingSavedSuccess ? "✅ تم حفظ إعدادات شركات التوصيل بنجاح !" : "💾 حفظ مفاتيح شركات التوصيل"}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Instagram Reels Showcase Manager Card */}
      <div style={{ background: 'white', padding: '24px', borderRadius: '16px', border: '1px solid var(--border-light)', boxShadow: 'var(--shadow-sm)', marginTop: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginBottom: '16px' }}>
          <button
            type="button"
            onClick={handleAddEmptyReel}
            style={{
              background: 'linear-gradient(135deg, #831843, #DB2777)',
              color: 'white',
              border: 'none',
              padding: '10px 18px',
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '0.9rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 4px 12px rgba(219, 39, 119, 0.25)'
            }}
          >
            <Plus size={18} />
            <span>إضافة فيديو Reel جديد</span>
          </button>
        </div>

        <form onSubmit={handleSaveReels} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {reelsList.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '36px 20px', background: '#F8FAFC', borderRadius: '14px', border: '1.5px dashed #CBD5E1', color: '#64748B' }}>
              <Video size={40} color="#94A3B8" style={{ margin: '0 auto 10px' }} />
              <p style={{ margin: '0 0 12px', fontWeight: 700, color: '#334155' }}>لا توجد فيديوهات Reels مضافة حالياً</p>
              <button
                type="button"
                onClick={handleAddEmptyReel}
                style={{ background: '#FFF1F2', color: '#BE123C', border: '1px solid #FECDD3', padding: '8px 16px', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
              >
                + أضف أول فيديو Reel الآن
              </button>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '16px' }}>
              {reelsList.map((reel, idx) => {
                const isUploadingThis = uploadingReelId === reel.id;
                return (
                  <div
                    key={reel.id}
                    style={{
                      background: '#F8FAFC',
                      borderRadius: '14px',
                      border: '1px solid #E2E8F0',
                      padding: '14px',
                      display: 'flex',
                      gap: '14px',
                      alignItems: 'stretch'
                    }}
                  >
                    {/* 9:16 Live Preview Box */}
                    <div style={{
                      width: '96px',
                      height: '170px',
                      borderRadius: '10px',
                      overflow: 'hidden',
                      background: '#0F172A',
                      flexShrink: 0,
                      position: 'relative',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      border: '1px solid #CBD5E1'
                    }}>
                      {reel.videoUrl ? (
                        <video
                          src={reel.videoUrl}
                          muted
                          loop
                          autoPlay
                          playsInline
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <span style={{ color: '#94A3B8', fontSize: '0.72rem', textAlign: 'center', padding: '6px', fontWeight: 700 }}>
                          لا يوجد فيديو بعد
                        </span>
                      )}
                      <span style={{
                        position: 'absolute',
                        top: 6,
                        right: 6,
                        background: 'rgba(0,0,0,0.65)',
                        color: 'white',
                        fontSize: '0.7rem',
                        fontWeight: 800,
                        padding: '2px 6px',
                        borderRadius: '6px'
                      }}>
                        #{idx + 1}
                      </span>
                    </div>

                    {/* Controls & Inputs */}
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 }}>
                      <label style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: isUploadingThis ? '#FEF3C7' : '#FFF1F2',
                        color: isUploadingThis ? '#92400E' : '#BE123C',
                        border: `1px solid ${isUploadingThis ? '#FDE68A' : '#FECDD3'}`,
                        fontWeight: 800,
                        fontSize: '0.8rem',
                        cursor: isUploadingThis ? 'wait' : 'pointer'
                      }}>
                        <Upload size={15} />
                        <span>
                          {isUploadingThis
                            ? `جاري الرفع لـ R2... (${uploadProgress}%)`
                            : (reel.videoUrl ? '🔄 تغيير ملف الفيديو (.mp4)' : '📤 رفع فيديو Reel (.mp4)')}
                        </span>
                        <input
                          type="file"
                          accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
                          disabled={Boolean(uploadingReelId)}
                          style={{ display: 'none' }}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadReelFile(reel.id, f);
                            e.target.value = '';
                          }}
                        />
                      </label>

                      <input
                        type="url"
                        value={reel.instagramUrl}
                        onChange={(e) => handleReelFieldChange(reel.id, 'instagramUrl', e.target.value)}
                        className="form-input"
                        placeholder="رابط الـ Reel في إنستغرام (https://www.instagram.com/reel/...)"
                        style={{ background: 'white', fontSize: '0.8rem', padding: '7px 10px', direction: 'ltr' }}
                      />

                      <input
                        type="text"
                        value={reel.caption}
                        onChange={(e) => handleReelFieldChange(reel.id, 'caption', e.target.value)}
                        className="form-input"
                        placeholder="عنوان قصير اختياري (مثال: تشكيلة الشتاء ✨)"
                        style={{ background: 'white', fontSize: '0.8rem', padding: '7px 10px' }}
                      />

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: '4px' }}>
                        <div style={{ display: 'flex', gap: '4px' }}>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveReel(idx, -1)}
                            title="تقديم"
                            style={{ background: 'white', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '4px 6px', cursor: idx === 0 ? 'not-allowed' : 'pointer', opacity: idx === 0 ? 0.4 : 1 }}
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            disabled={idx === reelsList.length - 1}
                            onClick={() => handleMoveReel(idx, 1)}
                            title="تأخير"
                            style={{ background: 'white', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '4px 6px', cursor: idx === reelsList.length - 1 ? 'not-allowed' : 'pointer', opacity: idx === reelsList.length - 1 ? 0.4 : 1 }}
                          >
                            <ArrowDown size={14} />
                          </button>
                          {reel.instagramUrl && (
                            <a
                              href={reel.instagramUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="تجربة رابط إنستغرام"
                              style={{ background: 'white', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '4px 6px', color: '#DB2777', display: 'inline-flex', alignItems: 'center' }}
                            >
                              <ExternalLink size={14} />
                            </a>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveReel(reel.id)}
                          title="حذف هذا الـ Reel"
                          style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.76rem', fontWeight: 800 }}
                        >
                          <Trash2 size={13} />
                          <span>حذف</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-start', marginTop: '4px' }}>
            <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', padding: '12px 24px', width: 'fit-content' }}>
              <Save size={16} />
              <span>{reelsSavedSuccess ? "✅ تم حفظ فيديوهات Reels بنجاح !" : "💾 حفظ تعديلات Instagram Reels"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
