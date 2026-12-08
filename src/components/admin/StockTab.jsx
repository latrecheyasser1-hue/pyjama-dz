import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Plus, Trash2, Edit2, Upload, Check, X, Layers, PlusCircle, MinusCircle, Printer, Image as ImageIcon, Barcode as BarcodeIcon, Pipette, Tag, Eye, EyeOff, ExternalLink } from 'lucide-react';
import ConfirmModal from './ConfirmModal';
import ColorPaletteModal from './ColorPaletteModal';
import { showToast } from '../../utils/toast';
import { formatPrice } from '../../utils/formatUtils';
import { sanitizeParentSku } from '../../utils/codpilotSku';
import { buildProductPath } from '../../utils/storeUrl';
import { supabase } from '../../lib/supabaseClient';
import { uploadImageToR2 } from '../../services/imageService';
import { IMAGE_FILE_ACCEPT, isSupportedImageFile, prepareImageForUpload } from '../../utils/imageUpload';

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
    } catch (e) { }
  }
  // 2. Direct boolean properties fallback
  if (product.isHidden === true || product.is_hidden === true) return true;
  if (product.isActiveOnWebsite === false || product.is_active === false) return true;
  return false;
};

const ALL_SIZES = ["Standard", "S", "M", "L", "XL", "2XL", "3XL", "4XL"];
const NUMERIC_CLOTHING_SIZES = ["34", "36", "38", "40", "42", "44", "46", "48"];

const normalizeVariantImages = (primaryImg, extraImages) => {
  const seen = new Set();
  const list = [];
  const add = (u) => {
    const clean = typeof u === 'string' ? u.trim() : '';
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      list.push(clean);
    }
  };
  add(primaryImg);
  if (Array.isArray(extraImages)) {
    extraImages.forEach(add);
  }
  return list;
};

const getParsedColorVariants = (prod) => {
  if (!prod) return [];
  let variants = prod.colorVariants;
  if (typeof variants === 'string') {
    try { variants = JSON.parse(variants); } catch (e) { variants = []; }
  }
  if (Array.isArray(variants) && variants.length > 0) return variants;

  // Fallback if variants is a single object
  if (variants && typeof variants === 'object' && !Array.isArray(variants) && (variants.color || variants.stock)) {
    return [variants];
  }

  // Fallback if product has legacy sizes array
  if (prod.sizes && Array.isArray(prod.sizes) && prod.sizes.length > 0) {
    const stockObj = {};
    prod.sizes.forEach(s => { stockObj[s] = typeof prod.stock === 'number' ? prod.stock : 10; });
    return [{ color: 'Standard', colorHex: '#CBD5E1', image: prod.image || '', stock: stockObj }];
  }

  // Fallback if product has simple stock number
  if (prod.stock !== undefined && prod.stock !== null && prod.stock !== '') {
    return [{ color: 'Standard', colorHex: '#CBD5E1', image: prod.image || '', stock: { Standard: Number(prod.stock) || 0 } }];
  }

  return [];
};

const findCategoryMatch = (prodCategory, categoriesList) => {
  if (!prodCategory || !Array.isArray(categoriesList)) return null;

  // Extract base category if it has a prefix (e.g. gros__satin, boutique__satin)
  let baseCat = prodCategory || '';
  if (baseCat.includes('__')) {
    baseCat = baseCat.split('__')[1] || '';
  }
  const pCat = String(baseCat).toLowerCase().trim();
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

const getProductCategoryGroupId = (prodCategory, categoriesList) => {
  const match = findCategoryMatch(prodCategory, categoriesList);
  if (match) return match.id;

  let baseCat = prodCategory || '';
  if (baseCat.includes('__')) {
    baseCat = baseCat.split('__')[1] || '';
  }
  return baseCat;
};

export default function StockTab({ products, onAddProduct, onUpdateProduct, onDeleteProduct, suppliers, settings, stockMode = 'livraison', onTabChange, isPosOpen, isActive = true }) {
  const categoriesList = Array.isArray(settings?.categories) ? settings.categories : [];
  const selectableCategories = categoriesList.filter(c => {
    if (!c || !c.id) return false;
    const catId = (c.id || '').toLowerCase().trim();
    if (catId === 'all' || catId === 'hot_sale' || catId === 'hot' || catId === 'promo' || catId === 'solde') return false;
    return true;
  });

  const filteredProductsByMode = useMemo(() => {
    const seen = new Set();
    return (products || []).filter(p => {
      if (!p || !p.id || seen.has(p.id)) return false;
      seen.add(p.id);
      if (stockMode === 'boutique') return p.category && (p.category === '__boutique__' || p.category.startsWith('boutique__'));
      if (stockMode === 'gros') return p.category && p.category.startsWith('gros__');
      if (stockMode === 'super_gros') return p.category && p.category.startsWith('super_gros__');
      return p.category && !p.category.includes('__');
    });
  }, [products, stockMode]);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedViewCategory, setSelectedViewCategory] = useState(null);

  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [sizeSystem, setSizeSystem] = useState('standard');
  const [minPointure, setMinPointure] = useState(36);
  const [maxPointure, setMaxPointure] = useState(42);
  const [activeColorPickerIndex, setActiveColorPickerIndex] = useState(null);
  const [pickerImageSrc, setPickerImageSrc] = useState('');
  const [pickerHoveredColor, setPickerHoveredColor] = useState('#E11D48');
  const [deleteModal, setDeleteModal] = useState({ isOpen: false, targetId: null, targetTitle: '' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const canvasRef = useRef(null);

  // Form State
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('satin');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [price, setPrice] = useState('');
  const [oldPrice, setOldPrice] = useState('');
  const [supplierName, setSupplierName] = useState(suppliers[0]?.name || '');
  const [images, setImages] = useState([]);
  const [barcode, setBarcode] = useState('');
  const [description, setDescription] = useState('Pyjama en tissu luxueux de haute qualité.');
  const [quickViewProduct, setQuickViewProduct] = useState(null);
  const activeQuickViewProduct = quickViewProduct ? (products.find(p => p.id === quickViewProduct.id) || quickViewProduct) : null;
  const [minQtyGros, setMinQtyGros] = useState(1);
  const [minQtySuperGros, setMinQtySuperGros] = useState(60);
  const [serieConfig, setSerieConfig] = useState({});
  const [isActiveOnWebsite, setIsActiveOnWebsite] = useState(true);
  const [bulkPrice5, setBulkPrice5] = useState('');
  const [linkedProductIds, setLinkedProductIds] = useState([]);
  const [crossSellSearch, setCrossSellSearch] = useState('');

  // Matrix State: Array of { color: string, image: string, images: string[], selectedSizes: { "M": 10, "L": 15 } }
  const [colorVariants, setColorVariants] = useState([
    { color: '', image: '', images: [], selectedSizes: {} }
  ]);

  useEffect(() => {
    let buffer = "";
    let lastKeyTime = Date.now();

    const handleKeyDown = (e) => {
      if (!isActive || isFormOpen || isPosOpen) {
        return;
      }
      const currentTime = Date.now();
      const timeDiff = currentTime - lastKeyTime;

      if (timeDiff > 80) {
        buffer = "";
      }
      lastKeyTime = currentTime;

      if (e.key.length === 1) {
        buffer += e.key;
      }

      if (e.key === 'Enter') {
        const potentialBarcode = buffer.trim();
        if (potentialBarcode.length >= 6) {
          e.preventDefault();
          e.stopPropagation();
          buffer = "";
          handleBarcodeScanned(potentialBarcode);
        }
      }
    };

    const handleBarcodeScanned = (scannedBarcode) => {
      const foundInCurrent = filteredProductsByMode.find(
        p => p.barcode && p.barcode.trim() === scannedBarcode
      );

      if (foundInCurrent) {
        setQuickViewProduct(foundInCurrent);
        showToast(`🔍 تم العثور على المنتج في القسم الحالي`, 'success');
      } else {
        const foundAnywhere = (products || []).find(
          p => p.barcode && p.barcode.trim() === scannedBarcode
        );

        if (foundAnywhere) {
          let targetTab = 'stock_livraison';
          if (foundAnywhere.category && foundAnywhere.category.startsWith('boutique__')) {
            targetTab = 'stock_boutique';
          } else if (foundAnywhere.category && foundAnywhere.category.startsWith('gros__')) {
            targetTab = 'stock_gros';
          }

          if (onTabChange) {
            onTabChange(targetTab);
          }
          setQuickViewProduct(foundAnywhere);
          showToast(`🔍 تم الانتقال للقسم المناسب وعرض المنتج`, 'success');
        } else {
          if (onTabChange) {
            onTabChange('stock_livraison');
          }
          setEditingId(null);
          setTitle('');
          setCategory(selectableCategories[0]?.id || 'satin');
          setPurchasePrice('');
          setPrice('');
          setOldPrice('');
          setBulkPrice5('');
          setLinkedProductIds([]);
          setCrossSellSearch('');
          setSupplierName(suppliers[0]?.name || '');
          setImages([]);
          setBarcode(scannedBarcode);
          setDescription('');
          setMinQtyGros(12);
          setMinQtySuperGros(60);
          setSerieConfig({});
          setColorVariants([{ color: '', image: '', images: [], selectedSizes: {} }]);
          setIsCustomCategory(false);
          setCustomCategoryInput('');
          setSizeSystem('standard');
          setIsFormOpen(true);

          showToast(`📋 كود SKU جديد: ${scannedBarcode}. تم فتح استمارة الإضافة في مخزن التوصيل.`, 'info');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [products, stockMode, filteredProductsByMode, selectableCategories, suppliers, onTabChange, isFormOpen, isPosOpen, isActive]);

  const handleToggleProductVisibility = async (p) => {
    const currentlyHidden = isProductHiddenFromStore(p);
    const nextHidden = !currentlyHidden;

    const descParts = (p.description || '').split('|||');
    let meta = {};
    try {
      meta = descParts[1] ? JSON.parse(descParts[1]) : {};
    } catch (e) {
      meta = {};
    }
    meta.isHidden = nextHidden;
    meta.hidden = nextHidden;
    meta.isActiveOnWebsite = !nextHidden;

    const updatedDescription = (descParts[0] || '') + '|||' + JSON.stringify(meta);
    const safeVariants = getParsedColorVariants(p);
    const updatedProd = {
      ...p,
      colorVariants: safeVariants.length > 0 ? safeVariants : (p.colorVariants || []),
      description: updatedDescription,
      isHidden: nextHidden,
      is_hidden: nextHidden,
      isActiveOnWebsite: !nextHidden,
      is_active: !nextHidden
    };

    // 1. Optimistic Update immediately in parent memory and localStorage only (skip full-row DB update)
    if (typeof onUpdateProduct === 'function') {
      onUpdateProduct(updatedProd, null, { skipDb: true });
    }

    // 2. Direct Supabase write: ONLY update description column! NEVER overwrite colorVariants or stock!
    try {
      await supabase
        .from('products')
        .update({ description: updatedDescription })
        .eq('id', p.id);
    } catch (e) {
      console.error('Error saving product visibility:', e);
    }

    showToast(nextHidden ? `🚫 تم إخفاء "${p.title}" من متجر الزبائن` : `👁️ تم تفعيل وإظهار "${p.title}" على متجر الزبائن مباشرة`, 'success');
  };

  const handleOpenNew = () => {
    setEditingId(null);
    setTitle('');
    setCategory(stockMode === 'livraison' ? 'satin' : '__' + stockMode);
    setPurchasePrice('');
    setPrice('');
    setOldPrice('');
    setBulkPrice5('');
    setLinkedProductIds([]);
    setCrossSellSearch('');
    setSupplierName(suppliers[0]?.name || '');
    setImages([]);
    setBarcode('');
    setDescription('');
    setMinQtyGros(12);
    setMinQtySuperGros(60);
    setSerieConfig({});
    setColorVariants([{ color: '', image: '', images: [], selectedSizes: {} }]);
    setIsCustomCategory(false);
    setCustomCategoryInput('');
    setSizeSystem('standard');
    setIsActiveOnWebsite(true);
    setIsFormOpen(true);
  };

  const handleOpenNewForCategory = (catId) => {
    handleOpenNew();
    setCategory(catId);
    setIsCustomCategory(false);
  };

  const handleOpenEdit = (p) => {
    if (!p) return;
    try {
      setEditingId(p.id);
      setTitle(p.title || '');

      let cleanCategory = p.category || '';
      if (cleanCategory && (cleanCategory.startsWith('gros__') || cleanCategory.startsWith('super_gros__') || cleanCategory.startsWith('boutique__'))) {
        cleanCategory = cleanCategory.split('__')[1] || '';
      }
      setCategory(cleanCategory);
      setPurchasePrice((p.purchasePrice !== undefined && p.purchasePrice !== null && p.purchasePrice !== '') ? p.purchasePrice : '');
      setPrice((p.price !== undefined && p.price !== null && p.price !== '') ? p.price : '');
      setOldPrice((p.oldPrice !== undefined && p.oldPrice !== null && p.oldPrice !== '') ? p.oldPrice : '');
      setSupplierName(p.supplier || suppliers[0]?.name || '');
      setImages(p.images && p.images.length > 0 ? p.images : (p.image ? [p.image] : []));
      setBarcode(p.sku || p.barcode || '');
      setDescription(p.description || '');

      let fallbackSizesObj = {};
      const colorVariantsArr = getParsedColorVariants(p);
      if (colorVariantsArr.length > 0) {
        setColorVariants(colorVariantsArr.map(cv => {
          const mergedImgs = normalizeVariantImages(cv.image, cv.images);
          return {
            color: cv.color || 'Standard',
            colorHex: cv.colorHex || '#CBD5E1',
            image: mergedImgs[0] || '',
            images: mergedImgs,
            selectedSizes: { ...(cv.stock || {}) }
          };
        }));
      } else {
        // Fallback from basic sizes
        (p.sizes || ["Standard"]).forEach(s => { fallbackSizesObj[s] = 10; });
        setColorVariants([{ color: 'Standard', colorHex: '#CBD5E1', image: '', images: [], selectedSizes: fallbackSizesObj }]);
      }

      const descParts = (p.description || '').split('|||');
      setDescription(descParts[0] || '');
      try {
        const meta = descParts[1] ? JSON.parse(descParts[1]) : {};
        setMinQtyGros(meta.minQtyGros || 1);
        setMinQtySuperGros(meta.minQtySuperGros || 60);
        setSerieConfig(meta.serieConfig || {});
        setBulkPrice5(meta.bulkPrice5 || '');
        setLinkedProductIds(meta.linkedProductIds || []);
        setCrossSellSearch('');
        const isHidden = (meta.isHidden !== undefined)
          ? Boolean(meta.isHidden)
          : ((meta.hidden !== undefined)
            ? Boolean(meta.hidden)
            : (meta.isActiveOnWebsite !== undefined ? !meta.isActiveOnWebsite : Boolean(p.isHidden || p.is_hidden)));
        setIsActiveOnWebsite(!isHidden);
      } catch (e) {
        setMinQtyGros(12);
        setMinQtySuperGros(60);
        setSerieConfig({});
        setBulkPrice5('');
        setLinkedProductIds([]);
        setCrossSellSearch('');
        setIsActiveOnWebsite(p.isHidden !== true && p.is_hidden !== true);
      }

      setIsCustomCategory(false);
      setCustomCategoryInput('');
      const firstVariantSizes = (colorVariantsArr[0]?.stock) || fallbackSizesObj || {};
      const sizeKeys = Object.keys(firstVariantSizes);
      const hasNumbers = sizeKeys.some(k => !isNaN(k) && Number(k) > 20);
      if (hasNumbers) {
        const nums = sizeKeys.filter(k => !isNaN(k) && String(k).trim() !== '').map(Number);
        const allEvenEu = nums.length > 0 && nums.every(n => n >= 34 && n <= 48 && n % 2 === 0);
        if (allEvenEu) {
          setSizeSystem('eu_numeric');
        } else {
          setSizeSystem('shoes');
          if (nums.length > 0) {
            setMinPointure(Math.min(...nums));
            setMaxPointure(Math.max(...nums));
          }
        }
      } else {
        setSizeSystem('standard');
      }

      setIsFormOpen(true);
    } catch (err) {
      console.error('Error opening edit modal:', err);
      setIsFormOpen(true);
    }
  };

  // Multiple Image Handlers
  const handleAddImageUrl = () => setImages(prev => [...prev, '']);
  const handleUpdateImageUrl = (index, val) => setImages(prev => prev.map((img, i) => i === index ? val : img));
  const handleRemoveImage = (index) => setImages(prev => prev.filter((_, i) => i !== index));
  const generateBarcode = () => setBarcode(String(100000000000 + Math.floor(Math.random() * 900000000000)));

  const handlePrintBarcodeDirectly = (product) => {
    const printWindow = window.open('', '_blank', 'width=400,height=400');
    const barcodeValue = product.barcode || String(100000000000 + Math.floor(Math.random() * 900000000000));
    printWindow.document.write(`
      <html>
        <head>
          <title>Print Barcode</title>
          <style>
            body { margin: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; font-family: sans-serif; overflow: hidden; background: #fff; }
            @page { margin: 0; }
            .price { font-size: 14px; font-weight: bold; margin-top: 4px; color: #000; }
            .title { font-size: 12px; font-weight: bold; margin-bottom: 4px; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #000; text-align: center; }
            svg { max-width: 100%; height: auto; }
          </style>
          <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js"></script>
        </head>
        <body>
          <div class="title">${product.title}</div>
          <svg id="barcode"></svg>
          <div class="price">${formatPrice(product.price)} DA</div>
          <script>
            window.onload = function() {
              JsBarcode("#barcode", "${barcodeValue}", {
                width: 1.2,
                height: 40,
                fontSize: 12,
                margin: 0,
                background: "#ffffff",
                lineColor: "#000000"
              });
              setTimeout(() => {
                window.focus();
                window.print();
                window.close();
              }, 250);
            };
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  // Matrix handlers
  const handleAddColor = () => {
    setColorVariants(prev => [...prev, { color: '', colorHex: '', image: '', images: [], selectedSizes: {} }]);
  };

  const handleRemoveColor = (index) => {
    setColorVariants(prev => prev.filter((_, i) => i !== index));
  };

  const handleColorNameChange = (index, newName) => {
    setColorVariants(prev => prev.map((item, i) => i === index ? { ...item, color: newName } : item));
  };

  const handleColorHexChange = (index, newHex) => {
    setColorVariants(prev => prev.map((item, i) => i === index ? { ...item, colorHex: newHex } : item));
  };

  const handleColorImageChange = (index, newImgUrl) => {
    setColorVariants(prev => prev.map((item, i) => {
      if (i !== index) return item;
      const existing = normalizeVariantImages(item.image, item.images);
      if (!newImgUrl) {
        const rest = existing.filter(u => u !== item.image);
        return { ...item, image: '', images: rest };
      }
      const nextImages = normalizeVariantImages(newImgUrl, existing);
      return { ...item, image: newImgUrl, images: nextImages };
    }));
  };

  const replaceVariantImageUrl = (index, oldUrl, newUrl) => {
    setColorVariants(prev => prev.map((item, i) => {
      if (i !== index) return item;
      const nextPrimary = item.image === oldUrl ? newUrl : item.image;
      const nextImgs = normalizeVariantImages(
        nextPrimary,
        (Array.isArray(item.images) ? item.images : []).map(u => (u === oldUrl ? newUrl : u))
      );
      return { ...item, image: nextPrimary || nextImgs[0] || '', images: nextImgs };
    }));
  };

  const handleSetVariantPrimaryImage = (index, imgUrl) => {
    if (!imgUrl) return;
    setColorVariants(prev => prev.map((item, i) => {
      if (i !== index) return item;
      const existing = normalizeVariantImages(item.image, item.images);
      const nextImgs = normalizeVariantImages(imgUrl, existing);
      return { ...item, image: imgUrl, images: nextImgs };
    }));
  };

  const handleRemoveVariantImage = (index, imgUrl) => {
    setColorVariants(prev => prev.map((item, i) => {
      if (i !== index) return item;
      const nextImgs = normalizeVariantImages(item.image, item.images).filter(u => u !== imgUrl);
      const nextPrimary = item.image === imgUrl ? (nextImgs[0] || '') : (item.image || nextImgs[0] || '');
      return { ...item, image: nextPrimary, images: nextImgs };
    }));
  };

  const handleVariantImageUpload = async (index, e) => {
    const input = e.target;
    const file = input?.files?.[0];
    if (!file) return;

    try {
      if (!(await isSupportedImageFile(file))) {
        showToast('⚠️ يرجى اختيار ملف صورة صالح (JPG, PNG, WebP, HEIC...)', 'warning');
        return;
      }

      const { dataUrl: compressedBase64, wasHeicConverted } = await prepareImageForUpload(file, {
        maxSize: 1200,
        preferredMime: 'image/webp',
        quality: 0.85,
        onHeicConverting: () => showToast('⏳ جاري تحويل صورة الآيفون (HEIC) تلقائياً...', 'info', 4000)
      });

      setImages(prev => prev.includes(compressedBase64) ? prev : [...prev, compressedBase64]);
      handleColorImageChange(index, compressedBase64);
      if (wasHeicConverted) {
        showToast('✅ تم تحويل صورة الآيفون (HEIC) وضغطها بنجاح!', 'success');
      }

      uploadImageToR2(compressedBase64, 'products').then(finalUrl => {
        if (finalUrl && finalUrl !== compressedBase64) {
          localPreviewByUrlRef.current.set(finalUrl, compressedBase64);
          setImages(prev => prev.map(item => item === compressedBase64 ? finalUrl : item));
          replaceVariantImageUrl(index, compressedBase64, finalUrl);
          setPickerImageSrc(prev => (prev === compressedBase64 ? finalUrl : prev));
        }
      }).catch(() => { });
    } catch (err) {
      console.error('Variant image upload failed:', err);
      showToast('❌ تعذرت قراءة هذه الصورة، يرجى المحاولة بصورة أخرى', 'error');
    } finally {
      if (input) input.value = '';
    }
  };

  const handleVariantSecondaryImagesUpload = async (index, e) => {
    const input = e.target;
    const files = Array.from(input?.files || []);
    if (files.length === 0) return;

    try {
      for (const file of files) {
        if (!(await isSupportedImageFile(file))) {
          showToast('⚠️ يرجى اختيار ملف صورة صالح (JPG, PNG, WebP, HEIC...)', 'warning');
          continue;
        }

        const { dataUrl: compressedBase64, wasHeicConverted } = await prepareImageForUpload(file, {
          maxSize: 1200,
          preferredMime: 'image/webp',
          quality: 0.85,
          onHeicConverting: () => showToast('⏳ جاري تحويل صورة الآيفون (HEIC) تلقائياً...', 'info', 4000)
        });

        setImages(prev => prev.includes(compressedBase64) ? prev : [...prev, compressedBase64]);
        setColorVariants(prev => prev.map((item, i) => {
          if (i !== index) return item;
          const existing = normalizeVariantImages(item.image, item.images);
          const nextImgs = normalizeVariantImages(existing[0] || compressedBase64, [...existing, compressedBase64]);
          return {
            ...item,
            image: item.image || nextImgs[0] || compressedBase64,
            images: nextImgs
          };
        }));

        if (wasHeicConverted) {
          showToast('✅ تم تحويل صورة الآيفون (HEIC) وضغطها بنجاح!', 'success');
        }

        uploadImageToR2(compressedBase64, 'products').then(finalUrl => {
          if (finalUrl && finalUrl !== compressedBase64) {
            localPreviewByUrlRef.current.set(finalUrl, compressedBase64);
            setImages(prev => prev.map(item => item === compressedBase64 ? finalUrl : item));
            replaceVariantImageUrl(index, compressedBase64, finalUrl);
          }
        }).catch(() => { });
      }
    } catch (err) {
      console.error('Secondary variant images upload failed:', err);
      showToast('❌ تعذرت قراءة بعض الصور، يرجى المحاولة بصورة أخرى', 'error');
    } finally {
      if (input) input.value = '';
    }
  };

  const localPreviewByUrlRef = useRef(new Map());
  const [isPickerLoading, setIsPickerLoading] = useState(false);

  const sampleCanvasColorAtClientPoint = (clientX, clientY) => {
    const canvas = canvasRef.current;
    if (!canvas || !canvas.width || !canvas.height) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor((clientX - rect.left) * scaleX)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor((clientY - rect.top) * scaleY)));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    try {
      const data = ctx.getImageData(x, y, 1, 1).data;
      const hex = '#' + ((1 << 24) + (data[0] << 16) + (data[1] << 8) + data[2]).toString(16).slice(1).toUpperCase();
      setPickerHoveredColor(hex);
      return hex;
    } catch {
      return null;
    }
  };

  const openImageColorPicker = (index) => {
    setPickerImageSrc('');
    setActiveColorPickerIndex(index);
    setPickerHoveredColor(colorVariants[index]?.colorHex || '#800020');
  };

  useEffect(() => {
    if (activeColorPickerIndex === null || !pickerImageSrc) return;

    let cancelled = false;
    let objectUrlToRevoke = null;

    const drawSourceToCanvas = (srcUrl) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        if (!srcUrl.startsWith('data:') && !srcUrl.startsWith('blob:')) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          if (cancelled || !canvasRef.current) return resolve();
          const canvas = canvasRef.current;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          const maxW = 500;
          const scale = img.width > maxW ? maxW / img.width : 1;
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve();
        };
        img.onerror = () => reject(new Error('Canvas image load failed'));
        img.src = srcUrl;
      });

    (async () => {
      setIsPickerLoading(true);
      try {
        // 1. Instant 0ms RAM hit if uploaded in current session or already a data/blob URL
        const cachedDataUrl = localPreviewByUrlRef.current.get(pickerImageSrc);
        if (cachedDataUrl) {
          await drawSourceToCanvas(cachedDataUrl);
          return;
        }
        if (pickerImageSrc.startsWith('data:') || pickerImageSrc.startsWith('blob:')) {
          await drawSourceToCanvas(pickerImageSrc);
          return;
        }

        // 2. For hosted Cloudflare R2 URLs, fetch via same-origin R2 proxy into a local Blob (immune to R2 CORS & Chrome cache)
        let fetchTarget = pickerImageSrc;
        if (pickerImageSrc.includes('.r2.dev/')) {
          fetchTarget = `/api/product-image?proxyUrl=${encodeURIComponent(pickerImageSrc)}`;
        }

        const res = await fetch(fetchTarget);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        objectUrlToRevoke = URL.createObjectURL(blob);
        await drawSourceToCanvas(objectUrlToRevoke);
      } catch (err) {
        console.warn('Pipette canvas load fallback:', err);
        showToast('⚠️ تعذر تحميل الصورة داخل القطارة، يمكنك اختيار اللون يدوياً من المربع الجانبي', 'warning');
      } finally {
        if (!cancelled) setIsPickerLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
  }, [activeColorPickerIndex, pickerImageSrc]);

  const handleToggleSize = (colorIndex, size) => {
    setColorVariants(prev => prev.map((item, i) => {
      if (i !== colorIndex) return item;
      const nextSizes = { ...item.selectedSizes };
      if (nextSizes[size] !== undefined) {
        delete nextSizes[size];
      } else {
        nextSizes[size] = 5; // default qty
      }
      return { ...item, selectedSizes: nextSizes };
    }));
  };

  const generatePointuresGlobally = () => {
    const min = Math.min(Number(minPointure), Number(maxPointure)) || 36;
    const max = Math.max(Number(minPointure), Number(maxPointure)) || 42;
    if (min > max) return;

    setColorVariants(prev => prev.map(variant => {
      const updatedSizes = { ...variant.selectedSizes };
      for (let i = min; i <= max; i++) {
        if (updatedSizes[String(i)] === undefined) {
          updatedSizes[String(i)] = 10;
        }
      }
      return { ...variant, selectedSizes: updatedSizes };
    }));
  };

  const handleSelectAllSizes = (colorIndex) => {
    let sizesList = [];
    if (sizeSystem === 'shoes') {
      const min = Math.min(Number(minPointure), Number(maxPointure)) || 36;
      const max = Math.max(Number(minPointure), Number(maxPointure)) || 42;
      const sizeKeys = Object.keys(colorVariants[colorIndex]?.selectedSizes || {}).filter(k => !isNaN(k) && k.trim() !== '').map(Number);
      const finalMin = sizeKeys.length > 0 ? Math.min(min, ...sizeKeys) : min;
      const finalMax = sizeKeys.length > 0 ? Math.max(max, ...sizeKeys) : max;
      for (let p = finalMin; p <= finalMax; p++) {
        sizesList.push(String(p));
      }
    } else if (sizeSystem === 'eu_numeric') {
      sizesList = NUMERIC_CLOTHING_SIZES;
    } else {
      sizesList = ALL_SIZES;
    }

    setColorVariants(prev => prev.map((item, i) => {
      if (i !== colorIndex) return item;
      const nextSizes = { ...item.selectedSizes };
      sizesList.forEach(size => {
        if (nextSizes[size] === undefined) {
          nextSizes[size] = 5; // default qty
        }
      });
      return { ...item, selectedSizes: nextSizes };
    }));
  };

  const handleDeselectAllSizes = (colorIndex) => {
    setColorVariants(prev => prev.map((item, i) => {
      if (i !== colorIndex) return item;
      return { ...item, selectedSizes: {} };
    }));
  };

  const handleSizeQtyChange = (colorIndex, size, qty) => {
    setColorVariants(prev => prev.map((item, i) => {
      if (i !== colorIndex) return item;
      return {
        ...item,
        selectedSizes: { ...item.selectedSizes, [size]: Number(qty) }
      };
    }));
  };

  const restockDebounceRef = useRef({});

  const triggerNotifyRestock = (productId, productTitle, size, newQty, color) => {
    if (!size || Number(newQty) <= 0) return;
    const key = `${productId || productTitle}_${color || ''}_${size}`;
    if (restockDebounceRef.current[key]) {
      clearTimeout(restockDebounceRef.current[key]);
    }

    restockDebounceRef.current[key] = setTimeout(async () => {
      delete restockDebounceRef.current[key];
      const payload = { productId, productTitle, size, color, newQty: Number(newQty) };
      try {
        const res = await fetch('/api/notify-restock', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-token': sessionStorage.getItem('admin_token') || import.meta.env.VITE_ADMIN_PARCEL_SECRET || 'pyjama_dz_sec_99a8b7c6d5e4f3'
          },
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          const data = await res.json();
          if (data.notifiedCount > 0) {
            showToast(`🔔 تم إرسال إشعار التوفر لـ ${data.notifiedCount} زبون عبر الواتساب`, 'success');
          }
        }
      } catch (err) {
        console.warn('Restock notify fetch failed:', err);
      }
    }, 300);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    // 1. Validation: Nom du Produit (Obligatoire)
    const cleanTitle = (title || '').trim();
    if (!cleanTitle) {
      showToast("⚠️ الرجاء إدخال إسم المنتج (Nom du pyjama obligatoire)", 'warning');
      return;
    }

    // 2. Validation: Catégorie (Obligatoire)
    let finalCategory;
    if (stockMode === 'boutique') {
      finalCategory = `boutique__${category}`;
    } else {
      const isCustom = category === '__custom__' || isCustomCategory;
      if (isCustom) {
        const customCat = (customCategoryInput || '').trim();
        if (!customCat) {
          showToast("⚠️ الرجاء إدخال إسم الصنف المخصص (Catégorie obligatoire)", 'warning');
          return;
        }
        const formattedCustom = customCat.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-') || 'custom';
        finalCategory = stockMode === 'livraison' ? formattedCustom : `${stockMode}__${formattedCustom}`;
      } else {
        if (!category || !category.trim()) {
          showToast("⚠️ الرجاء تحديد صنف المنتج (Catégorie obligatoire)", 'warning');
          return;
        }
        finalCategory = stockMode === 'livraison' ? category : `${stockMode}__${category}`;
      }
    }

    // 3. Validation: Fournisseur (Obligatoire)
    const cleanSupplier = (supplierName || '').trim();
    if (!cleanSupplier) {
      showToast("⚠️ الرجاء اختيار المورد (Fournisseur obligatoire)", 'warning');
      return;
    }

    // 4. Validation: SKU (Obligatoire - normalize whitespace to hyphens for CodPilot compatibility)
    const cleanBarcode = sanitizeParentSku(barcode);
    if (!cleanBarcode) {
      showToast("⚠️ الرجاء إدخال كود الـ SKU الخاص بالمنتج (SKU obligatoire)", 'warning');
      return;
    }

    // Vérifier l'unicité du SKU parmi les autres produits
    const duplicateProduct = (products || []).find(p =>
      (p.sku || p.barcode) && String(p.sku || p.barcode).trim() === cleanBarcode &&
      String(p.id) !== String(editingId || '')
    );
    if (duplicateProduct) {
      showToast(`⚠️ هذا الـ SKU (${cleanBarcode}) مستخدم مسبقاً في منتج: "${duplicateProduct.title}"`, 'warning');
      return;
    }

    // 5. Validation: Prix (Obligatoire)
    const numPrice = Number(price);
    if (price === '' || isNaN(numPrice) || numPrice <= 0) {
      showToast("⚠️ الرجاء إدخال سعر البيع بالدينار (Prix de vente obligatoire)", 'warning');
      return;
    }

    if (stockMode !== 'gros') {
      const numPurchasePrice = Number(purchasePrice);
      if (purchasePrice === '' || isNaN(numPurchasePrice) || numPurchasePrice <= 0) {
        showToast("⚠️ الرجاء إدخال سعر الشراء بالدينار (Prix d'achat obligatoire)", 'warning');
        return;
      }
    } else {
      const numOldPrice = Number(oldPrice);
      if (oldPrice === '' || isNaN(numOldPrice) || numOldPrice <= 0) {
        showToast("⚠️ الرجاء إدخال سعر السيري Super Gros بالدينار", 'warning');
        return;
      }
      if (!minQtySuperGros || Number(minQtySuperGros) <= 0) {
        showToast("⚠️ الرجاء تحديد الحد الأدنى لـ Super Gros", 'warning');
        return;
      }
      if (!serieConfig || Object.keys(serieConfig).length === 0) {
        showToast("⚠️ الرجاء تحديد مقاسات السيري الواحدة وكمياتها", 'warning');
        return;
      }
    }

    // 6. Validation: Couleurs & Tailles (Obligatoire)
    if (!colorVariants || colorVariants.length === 0) {
      showToast("⚠️ الرجاء إضافة لون واحد على الأقل مع مقاساته (Matrice Couleurs & Tailles)", 'warning');
      return;
    }

    for (let i = 0; i < colorVariants.length; i++) {
      const cv = colorVariants[i];
      if (!cv.color || !cv.color.trim()) {
        showToast(`⚠️ الرجاء كتابة إسم اللون #${i + 1} (مثال: أحمر، Rose Poudre...)`, 'warning');
        return;
      }

      if (stockMode !== 'gros') {
        const sizesEntries = Object.entries(cv.selectedSizes || {});
        const hasValidSizeQty = sizesEntries.some(([_, qty]) => Number(qty) > 0);
        if (sizesEntries.length === 0 || !hasValidSizeQty) {
          showToast(`⚠️ الرجاء تحديد المقاسات وإدخال الكمية المتوفرة للون "${cv.color.trim()}"`, 'warning');
          return;
        }
      }
    }

    // 7. Validation: Formater les variantes et vérifier les photos (Au moins une photo obligatoire)
    const allAvailableSizesSet = new Set();
    let formattedVariants = colorVariants.map(cv => {
      const stockObj = {};
      Object.entries(cv.selectedSizes || {}).forEach(([sz, qty]) => {
        if (qty !== undefined && qty !== null && qty !== '') {
          stockObj[sz] = Number(qty) || 0;
          allAvailableSizesSet.add(sz);
        }
      });
      const mergedImgs = normalizeVariantImages(cv.image, cv.images);
      return {
        color: cv.color.trim(),
        colorHex: cv.colorHex || "#CBD5E1",
        image: mergedImgs[0] || "",
        images: mergedImgs,
        stock: stockObj
      };
    });

    const rawCandidateImages = [
      ...formattedVariants.flatMap(cv => normalizeVariantImages(cv.image, cv.images)),
      ...(images || [])
    ].filter(img => img && img.trim() !== "");

    if (rawCandidateImages.length === 0) {
      showToast("⚠️ الرجاء رفع صورة واحدة على الأقل للمنتج (Au moins une photo obligatoire)", 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      // Guarantee zero inline Base64 enters Supabase: upload any pending data:image/* to Cloudflare R2 first (deduplicated)
      const uniqueBase64 = Array.from(new Set(rawCandidateImages.filter(img => img.startsWith('data:image/'))));
      if (uniqueBase64.length > 0) {
        showToast('⏳ جاري رفع صور المنتج إلى سحابة Cloudflare R2...', 'info', 3000);
      }

      const uploadedUrlMap = new Map();
      await Promise.all(
        uniqueBase64.map(async (b64) => {
          const hostedUrl = await uploadImageToR2(b64, 'products', { strict: true });
          uploadedUrlMap.set(b64, hostedUrl);
        })
      );
      const resolveHostedUrl = (u) => (u && uploadedUrlMap.has(u) ? uploadedUrlMap.get(u) : u);

      formattedVariants = formattedVariants.map((cv) => {
        const resolvedList = normalizeVariantImages(
          resolveHostedUrl(cv.image),
          (cv.images || []).map(resolveHostedUrl)
        );
        return {
          ...cv,
          image: resolvedList[0] || '',
          images: resolvedList
        };
      });

      const resolvedGeneralImages = (images || [])
        .filter(img => img && img.trim() !== "")
        .map(resolveHostedUrl);

      const derivedPrimaryImages = formattedVariants.map(cv => cv.image).filter(img => img && img.trim() !== "");
      const derivedSecondaryImages = formattedVariants.flatMap(cv => (cv.images || []).slice(1)).filter(img => img && img.trim() !== "");
      const finalImages = Array.from(new Set([...derivedPrimaryImages, ...derivedSecondaryImages, ...resolvedGeneralImages]));
      setImages(finalImages);

      // Note: Description est facultative (Optionnelle) selon la demande de l'utilisateur
      const existingMeta = (() => {
        try {
          const parts = (editingId ? products.find(p => p.id === editingId)?.description : '')?.split('|||');
          return parts && parts[1] ? JSON.parse(parts[1]) : {};
        } catch (e) { return {}; }
      })();

      const serializedDescription = (description || '') + '|||' + JSON.stringify({
        ...existingMeta,
        minQtyGros: Number(minQtyGros || 1),
        minQtySuperGros: Number(minQtySuperGros || 60),
        serieConfig: serieConfig,
        bulkPrice5: Number(bulkPrice5 || 0),
        linkedProductIds: linkedProductIds,
        isHidden: !isActiveOnWebsite,
        isActiveOnWebsite: isActiveOnWebsite
      });

      const nowIso = new Date().toISOString();
      const productData = {
        id: editingId || Date.now(),
        created_at: editingId
          ? (products.find(p => p.id === editingId)?.created_at || nowIso)
          : nowIso,
        updated_at: nowIso,
        title: cleanTitle,
        category: finalCategory,
        purchasePrice: stockMode === 'gros' ? 0 : Number(purchasePrice),
        price: numPrice,
        oldPrice: Number(oldPrice) || 0,
        supplier: cleanSupplier,
        images: finalImages,
        image: finalImages[0] || '',
        barcode: cleanBarcode,
        description: serializedDescription,
        isHidden: !isActiveOnWebsite,
        isActiveOnWebsite: isActiveOnWebsite,
        sizes: Array.from(allAvailableSizesSet).length > 0 ? Array.from(allAvailableSizesSet) : ["Standard"],
        colorVariants: formattedVariants,
        promo: stockMode === 'gros' ? false : Number(oldPrice) > numPrice,
        badge: stockMode === 'gros' ? "Gros 📦" : (Number(oldPrice) > numPrice ? "Promo 🔥" : "Nouveau ✨")
      };

      if (editingId) {
        onUpdateProduct(productData);
        const prevProd = products.find(p => p.id === editingId);
        const prevVariants = getParsedColorVariants(prevProd);
        (productData.colorVariants || []).forEach(cv => {
          const prevCv = prevVariants.find(pv => (pv.color || pv.name) === (cv.color || cv.name));
          Object.entries(cv.stock || {}).forEach(([sz, qty]) => {
            const nextQ = Number(qty) || 0;
            const prevQ = Number(prevCv?.stock?.[sz] || 0);
            if (nextQ > prevQ && nextQ > 0) {
              triggerNotifyRestock(productData.id, productData.title, sz, nextQ, cv.color || cv.name);
            }
          });
        });
      } else {
        onAddProduct(productData);
        (productData.colorVariants || []).forEach(cv => {
          Object.entries(cv.stock || {}).forEach(([sz, qty]) => {
            const nextQ = Number(qty) || 0;
            if (nextQ > 0) {
              triggerNotifyRestock(productData.id, productData.title, sz, nextQ, cv.color || cv.name);
            }
          });
        });
      }

      setIsFormOpen(false);
    } catch (uploadErr) {
      console.error('Product image R2 upload / save failed:', uploadErr);
      showToast(`❌ تعذر رفع الصور إلى سحابة Cloudflare R2: ${uploadErr.message || 'تحقق من إعدادات البيئة في Vercel'}`, 'error', 6000);
    } finally {
      setTimeout(() => setIsSubmitting(false), 500);
    }
  };

  // Quick stock quantity adjuster
  const handleQuickQtyAdjust = (product, colorIdx, size, delta) => {
    const colorVariantsArr = getParsedColorVariants(product);
    const targetCv = colorVariantsArr[colorIdx];
    const currentQty = Number(targetCv?.stock?.[size] || 0);
    const nextQty = Math.max(0, currentQty + delta);

    const updatedVariants = colorVariantsArr.map((cv, i) => {
      if (i !== colorIdx) return cv;
      return {
        ...cv,
        stock: { ...cv.stock, [size]: nextQty }
      };
    });

    const updatedProduct = {
      ...product,
      colorVariants: updatedVariants
    };

    onUpdateProduct(updatedProduct, { colorIdx, size, qty: nextQty });

    if (delta > 0 && nextQty > 0) {
      triggerNotifyRestock(product.id, product.title, size, nextQty, targetCv?.color || targetCv?.name);
    }
  };

  // Direct stock quantity setter (number input box)
  const handleDirectStockChange = (product, colorIdx, size, newQtyVal) => {
    const colorVariantsArr = getParsedColorVariants(product);
    const targetCv = colorVariantsArr[colorIdx];
    const currentQty = Number(targetCv?.stock?.[size] || 0);
    const nextQty = (newQtyVal === '' || isNaN(Number(newQtyVal))) ? 0 : Math.max(0, parseInt(newQtyVal, 10));

    const updatedVariants = colorVariantsArr.map((cv, i) => {
      if (i !== colorIdx) return cv;
      return {
        ...cv,
        stock: { ...cv.stock, [size]: nextQty }
      };
    });

    const updatedProduct = {
      ...product,
      colorVariants: updatedVariants
    };

    onUpdateProduct(updatedProduct, { colorIdx, size, qty: nextQty });

    if (nextQty > currentQty && nextQty > 0) {
      triggerNotifyRestock(product.id, product.title, size, nextQty, targetCv?.color || targetCv?.name);
    }
  };

  // Selected supplier phone
  const selectedSupplierObj = suppliers.find(s => s.name === supplierName);

  const getStockModeTitle = () => {
    switch (stockMode) {
      case 'boutique': return '🏪 مخزن المحل (Stock Boutique)';
      case 'gros': return '📦 مخزن الجملة والجملة الكبيرة (Stock Gros & Super Gros)';
      case 'super_gros': return '👑 مخزن الجملة الكبيرة (Stock Super Gros)';
      case 'livraison':
      default:
        return '🚚 مخزن التوصيل (Stock Livraison)';
    }
  };

  return (
    <>
      <div className="animate-fade-up">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
          <div>
            <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--burgundy-dark)' }}>
              {getStockModeTitle()}
            </h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              Ajoutez vos pyjamas avec prix d'achat/vente, photos, et gérez les quantités exactes par couleur et taille.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="text"
              placeholder="بحث عن منتج أو SKU..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="form-input"
              style={{ width: '230px' }}
            />
            <button onClick={handleOpenNew} className="btn btn-primary">
              <Plus size={18} />
              <span>إضافة منتج جديد (Ajouter un Pyjama)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Form Modal */}
      {isFormOpen && (
        <div className="modal-overlay" style={{ zIndex: 9999 }}>
          <div className="modal-content" style={{ maxWidth: '800px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--burgundy)' }}>
                {editingId ? "✏️ تعديل المنتج (Modifier Pyjama)" : "✨ إضافة منتج جديد للمخزون"}
              </h3>
              <button onClick={() => setIsFormOpen(false)} style={{ background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer' }}>&times;</button>
            </div>

            <form
              onSubmit={handleSubmit}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
                  e.preventDefault();
                }
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: stockMode === 'livraison' ? '1fr 1fr' : '1fr', gap: '16px' }}>
                <div className="form-group">
                  <label className="form-label">إسم المنتج (Nom du Pyjama) *</label>
                  <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} className="form-input" placeholder="Ex: Ensemble Royale Satin..." />
                </div>
                {stockMode !== 'boutique' && (
                  <div className="form-group">
                    <label className="form-label">الصنف (Catégorie) *</label>
                    <select
                      value={isCustomCategory ? '__custom__' : category}
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          setIsCustomCategory(true);
                          setCategory('__custom__');
                        } else {
                          setIsCustomCategory(false);
                          setCategory(e.target.value);
                        }
                      }}
                      className="form-select"
                      style={{ marginBottom: (isCustomCategory || category === '__custom__') ? '8px' : '4px', fontWeight: 700 }}
                    >
                      {selectableCategories.map(cat => (
                        <option key={cat.id} value={cat.id}>
                          {cat.title}
                        </option>
                      ))}
                      <option value="__custom__">➕ إضافة صنف آخر مخصص (Autre catégorie)...</option>
                    </select>

                    {(isCustomCategory || category === '__custom__') && (
                      <input
                        type="text"
                        required
                        value={customCategoryInput}
                        placeholder="أدخل معرف أو إسم الصنف (مثال: robes-soiree)"
                        className="form-input"
                        style={{ marginBottom: '4px' }}
                        onChange={(e) => setCustomCategoryInput(e.target.value)}
                      />
                    )}
                    <span style={{ fontSize: '0.78rem', color: 'var(--burgundy-dark)', fontWeight: 600 }}>
                      💡 نصيحة: لإضافة صنف جديد بالكامل مع إيموجي وصورة، استخدم تبويب "🏷️ الأقسام والتصنيفات" في القائمة الجانبية.
                    </span>
                  </div>
                )}

                {stockMode === 'livraison' && (
                  <div className="form-group" style={{
                    gridColumn: '1 / -1',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: isActiveOnWebsite ? '#F0FDF4' : '#FEF2F2',
                    padding: '14px 18px',
                    borderRadius: '10px',
                    border: isActiveOnWebsite ? '1.5px solid #86EFAC' : '1.5px solid #FCA5A5',
                    marginBottom: '8px',
                    transition: 'all 0.2s ease'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <span style={{ fontSize: '1.4rem' }}>{isActiveOnWebsite ? '🌐' : '🚫'}</span>
                      <div>
                        <label htmlFor="isActiveOnWebsite" style={{ fontSize: '0.92rem', fontWeight: 800, color: isActiveOnWebsite ? '#15803D' : '#DC2626', cursor: 'pointer', userSelect: 'none', margin: 0, display: 'block' }}>
                          {isActiveOnWebsite ? 'المنتج مفعل وظاهر على متجر الزبائن' : 'المنتج مخفي حالياً من المتجر (لن يظهر للزبائن)'}
                        </label>
                        <span style={{ fontSize: '0.78rem', color: '#64748B' }}>
                          {isActiveOnWebsite ? 'يمكن لجميع زبائن المتجر تصفح هذا الموديل وطلبه مباشرة.' : 'المنتج مخفي تماماً على الزبائن ويبقى محفوظاً هنا في الستوك فقط.'}
                        </span>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      id="isActiveOnWebsite"
                      checked={isActiveOnWebsite}
                      onChange={(e) => setIsActiveOnWebsite(e.target.checked)}
                      style={{ width: '22px', height: '22px', cursor: 'pointer', accentColor: '#16A34A' }}
                    />
                  </div>
                )}
              </div>

              {/* Pricing Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: stockMode === 'gros' ? '1fr 1fr' : (stockMode === 'livraison' ? '1fr 1fr 1fr 1fr' : '1fr 1fr 1fr'), gap: '16px', background: '#F7F5F2', padding: '16px', borderRadius: '12px' }}>
                {stockMode !== 'gros' && (
                  <div className="form-group">
                    <label className="form-label">سعر الشراء (Prix d'achat DA) *</label>
                    <input type="number" required value={purchasePrice} onChange={(e) => setPurchasePrice(e.target.value)} onWheel={(e) => e.target.blur()} className="form-input" style={{ borderColor: '#1F8A55' }} />
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">{stockMode === 'gros' ? "سعر السيري (Prix Série Gros) *" : "سعر البيع (Prix de Vente DA) *"}</label>
                  <input type="number" required value={price} onChange={(e) => setPrice(e.target.value)} onWheel={(e) => e.target.blur()} className="form-input" style={{ borderColor: 'var(--burgundy)', fontWeight: 800 }} />
                </div>
                <div className="form-group">
                  {stockMode === 'gros' ? (
                    <>
                      <label className="form-label">سعر السيري (Prix Série Super Gros) *</label>
                      <input type="number" required value={oldPrice} onChange={(e) => setOldPrice(e.target.value)} onWheel={(e) => e.target.blur()} className="form-input" style={{ borderColor: '#4F46E5', fontWeight: 800 }} />
                    </>
                  ) : (
                    <>
                      <label className="form-label">السعر القديم قبل الخصم (DA)</label>
                      <input type="number" value={oldPrice} onChange={(e) => setOldPrice(e.target.value)} onWheel={(e) => e.target.blur()} className="form-input" />
                    </>
                  )}
                </div>
                {(stockMode === 'livraison' || stockMode === 'boutique') && (
                  <div className="form-group">
                    <label className="form-label" style={{ color: 'var(--burgundy-dark)', fontWeight: 800 }}>💰 سعر 5 حبات فما فوق (DA)</label>
                    <input type="number" value={bulkPrice5} onChange={(e) => setBulkPrice5(e.target.value)} onWheel={(e) => e.target.blur()} className="form-input" style={{ borderColor: 'var(--burgundy-dark)', fontWeight: 800 }} placeholder="مثال: 1000" />
                  </div>
                )}
              </div>

              {/* Serie Config for Gros */}
              {stockMode === 'gros' && (
                <div style={{ background: '#F1F5F9', padding: '16px', borderRadius: '12px', marginTop: '16px', border: '1px solid #CBD5E1' }}>
                  <h4 style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--burgundy-dark)', marginBottom: '12px' }}>
                    📦 إعدادات السيري (Configuration de la Série)
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <div className="form-group">
                      <label className="form-label">الحد الأدنى من السيريات لـ Super Gros (Min Séries) *</label>
                      <input type="number" required value={minQtySuperGros} onChange={(e) => setMinQtySuperGros(e.target.value)} className="form-input" style={{ borderColor: '#4F46E5', maxWidth: '200px', fontWeight: 800 }} />
                    </div>
                    <div>
                      <label className="form-label" style={{ marginBottom: '8px' }}>محتوى السيري الواحدة (اختر المقاسات وكمية كل مقاس):</label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                        {ALL_SIZES.map(size => {
                          const isChecked = serieConfig[size] !== undefined;
                          return (
                            <button
                              type="button"
                              key={size}
                              onClick={() => {
                                setSerieConfig(prev => {
                                  const next = { ...prev };
                                  if (next[size] !== undefined) delete next[size];
                                  else next[size] = 1;
                                  return next;
                                });
                              }}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '6px',
                                border: isChecked ? '2px solid var(--burgundy)' : '1px solid var(--border-light)',
                                background: isChecked ? 'var(--rose-light)' : '#FFF',
                                fontWeight: 700,
                                cursor: 'pointer'
                              }}
                            >
                              {isChecked ? '✅ ' : ''}{size}
                            </button>
                          );
                        })}
                      </div>

                      {Object.keys(serieConfig).length > 0 && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: '10px', background: '#FFF', padding: '10px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                          {Object.entries(serieConfig).map(([sz, qty]) => (
                            <div key={sz}>
                              <label style={{ fontSize: '0.75rem', fontWeight: 700 }}>{sz} (الكمية):</label>
                              <input
                                type="number"
                                min="1"
                                value={qty}
                                onChange={(e) => {
                                  const val = Math.max(1, parseInt(e.target.value) || 1);
                                  setSerieConfig(prev => ({ ...prev, [sz]: val }));
                                }}
                                className="form-input"
                                style={{ padding: '6px', textAlign: 'center', fontWeight: 800 }}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                      {Object.keys(serieConfig).length > 0 && (
                        <div style={{ marginTop: '8px', fontSize: '0.85rem', fontWeight: 800, color: 'var(--burgundy-dark)' }}>
                          مجموع القطع في السيري الواحدة: {Object.values(serieConfig).reduce((sum, q) => sum + q, 0)} قطعة
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Supplier Selection */}
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '16px', alignItems: 'end' }}>
                <div className="form-group">
                  <label className="form-label">المورد (Fournisseur) *</label>
                  <select value={supplierName} onChange={(e) => setSupplierName(e.target.value)} className="form-select">
                    <option value="">-- Choisir un fournisseur --</option>
                    {suppliers.map(s => (
                      <option key={s.id} value={s.name}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">رقم هاتف المورد (Téléphone)</label>
                  <input type="text" readOnly disabled value={selectedSupplierObj?.phone || "N/A"} className="form-input" style={{ background: '#EEE' }} />
                </div>
              </div>

              {/* SKU Field (stored seamlessly in barcode column for CodPilot compatibility) */}
              <div className="form-group" style={{ background: '#F0F9FF', padding: '16px', borderRadius: '12px', border: '1px solid #BAE6FD' }}>
                <label className="form-label">SKU المنتج (الكود المرجعي للمنتج) *</label>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                  <input
                    type="text"
                    required
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                      }
                    }}
                    className="form-input"
                    placeholder="مثال: PYJ-SAT-01 أو ROBE-817"
                    style={{ flex: 1, fontWeight: 'bold', direction: 'ltr', textAlign: 'left' }}
                  />
                  <button type="button" onClick={generateBarcode} className="btn btn-secondary" style={{ flexShrink: 0 }} title="توليد كود عشوائي">
                    <Layers size={16} /> توليد تلقائي
                  </button>
                </div>
              </div>

              {/* Multi-Color & Multi-Size Matrix */}
              {stockMode !== 'gros' ? (
                <div style={{ border: '2px dashed var(--border-light)', padding: '16px', borderRadius: '12px', background: '#FAF8F5' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                    <h4 style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--burgundy-dark)' }}>
                      🎨 الألوان والمقاسات والكمية (Matrice Couleurs & Tailles)
                    </h4>
                    <button type="button" onClick={handleAddColor} className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: '0.8rem' }}>
                      <Plus size={14} /> إضافة لون آخر
                    </button>
                  </div>

                  {/* NOUVEAU: Selecteur de type de tailles et generateur de pointures */}
                  <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', padding: '14px', borderRadius: '10px', marginBottom: '14px', display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'center' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <label style={{ fontSize: '0.8rem', fontWeight: 800, color: '#334155' }}>نوع المقاسات (Type de Tailles) :</label>
                      <select
                        value={sizeSystem}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSizeSystem(val);
                          if (val === 'clothes') {
                            setColorVariants(prev => prev.map(cv => ({ ...cv, selectedSizes: { "M": 5, "L": 5 } })));
                          } else if (val === 'eu_numeric') {
                            setColorVariants(prev => prev.map(cv => ({ ...cv, selectedSizes: { "36": 5, "38": 5, "40": 5 } })));
                          } else {
                            setColorVariants(prev => prev.map(cv => ({ ...cv, selectedSizes: {} })));
                          }
                        }}
                        style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#FFF', fontWeight: 700 }}
                      >
                        <option value="clothes">👚 ملابس (S, M, L...)</option>
                        <option value="eu_numeric">👗 ملابس بالأرقام (34, 36, 38 ... 48)</option>
                        <option value="shoes">👟 أحذية (Pointures / Chaussures)</option>
                      </select>
                    </div>

                    {sizeSystem === 'shoes' && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end', borderLeft: '2px solid #E2E8F0', paddingLeft: '14px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '90px' }}>
                          <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569' }}>أصغر مقاس :</label>
                          <input
                            type="number"
                            min="1"
                            value={minPointure}
                            onChange={(e) => setMinPointure(e.target.value)}
                            style={{ padding: '6px', borderRadius: '6px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 800 }}
                          />
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '90px' }}>
                          <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569' }}>أكبر مقاس :</label>
                          <input
                            type="number"
                            min="1"
                            value={maxPointure}
                            onChange={(e) => setMaxPointure(e.target.value)}
                            style={{ padding: '6px', borderRadius: '6px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 800 }}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={generatePointuresGlobally}
                          className="btn btn-secondary"
                          style={{ padding: '8px 14px', height: '38px', background: 'linear-gradient(135deg, #1E293B, #334155)', color: '#FFF', fontWeight: 800, border: 'none' }}
                        >
                          ⚡ توليد المقاسات (Générer)
                        </button>
                      </div>
                    )}
                  </div>

                  {colorVariants.map((variant, cIndex) => {
                    const variantImgs = normalizeVariantImages(variant.image, variant.images);
                    const variantImg = variant.image || variantImgs[0] || '';
                    const secondaryImgs = variantImgs.filter(u => u !== variantImg);
                    return (
                      <div key={cIndex} style={{ background: 'white', padding: '14px', borderRadius: '10px', marginBottom: '14px', border: '1px solid var(--border-light)' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', marginBottom: '10px', background: '#F8FAFC', padding: '10px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                          <span style={{ fontWeight: 800, color: 'var(--burgundy)' }}>#{cIndex + 1} اللون :</span>

                          {/* Primary Image Thumbnail & Selector for this variant */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            {variantImg ? (
                              <div style={{ position: 'relative' }}>
                                <img src={variantImg} alt="variant" style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '8px', border: '2px solid var(--burgundy)' }} />
                                <span style={{ position: 'absolute', bottom: '-5px', left: '50%', transform: 'translateX(-50%)', background: 'var(--burgundy)', color: '#FFF', fontSize: '0.58rem', fontWeight: 800, padding: '1px 5px', borderRadius: '999px', whiteSpace: 'nowrap' }}>
                                  أساسية
                                </span>
                              </div>
                            ) : (
                              <div style={{ width: '48px', height: '48px', borderRadius: '8px', background: '#E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.62rem', color: '#64748B', textAlign: 'center' }}>
                                أساسية
                              </div>
                            )}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              {images.length > 0 && (
                                <select
                                  value={variantImg}
                                  onChange={(e) => handleColorImageChange(cIndex, e.target.value)}
                                  style={{ fontSize: '0.75rem', padding: '2px 4px', borderRadius: '4px', border: '1px solid #CBD5E1', maxWidth: '118px' }}
                                >
                                  <option value="">-- صورة أساسية --</option>
                                  {images.map((imgUrl, iIdx) => (
                                    <option key={iIdx} value={imgUrl}>صورة #{iIdx + 1}</option>
                                  ))}
                                </select>
                              )}
                              <label style={{ fontSize: '0.72rem', color: 'var(--burgundy)', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                <Upload size={12} /> رفع صورة أساسية
                                <input type="file" accept={IMAGE_FILE_ACCEPT} style={{ display: 'none' }} onChange={(e) => handleVariantImageUpload(cIndex, e)} />
                              </label>
                            </div>
                          </div>

                          {/* Color Square Box & Eyedropper Launcher */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() => openImageColorPicker(cIndex)}
                              title="اضغط لاختيار اللون من الصورة"
                              style={{
                                width: '42px',
                                height: '42px',
                                borderRadius: '8px',
                                background: variant.colorHex || '#FFFFFF',
                                border: variant.colorHex ? '2px solid #334155' : '2px dashed #94A3B8',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                boxShadow: '0 2px 4px rgba(0,0,0,0.05)',
                                position: 'relative'
                              }}
                            >
                              {!variant.colorHex && <Pipette size={18} color="#64748B" />}
                            </button>
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                              <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--burgundy)' }}>
                                {variant.colorHex ? 'درجة اللون:' : 'مربع اللون (فارغ):'}
                              </span>
                              <span style={{ fontSize: '0.75rem', color: '#64748B', fontFamily: 'monospace' }}>
                                {variant.colorHex || 'اضغط للاختيار'}
                              </span>
                            </div>
                          </div>

                          <div style={{ flex: 1, minWidth: '160px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <input
                              type="text"
                              placeholder="اسم اللون (Ex: Rose Poudre, أحمر)..."
                              value={variant.color}
                              onChange={(e) => handleColorNameChange(cIndex, e.target.value)}
                              className="form-input"
                              style={{ flex: 1, padding: '6px 10px', fontWeight: 700 }}
                            />
                            {colorVariants.length > 1 && (
                              <button type="button" onClick={() => handleRemoveColor(cIndex)} style={{ background: 'none', border: 'none', color: '#D32F2F', cursor: 'pointer' }}>
                                <Trash2 size={18} />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Secondary / Extra Photos Strip for this specific color */}
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px', padding: '8px 10px', background: '#FDFBFA', borderRadius: '8px', border: '1px dashed #E2D9D0' }}>
                          <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#64748B', marginLeft: '4px' }}>
                            🖼️ صور فرعية لهذا اللون ({secondaryImgs.length}):
                          </span>

                          {secondaryImgs.map((sUrl, sIdx) => (
                            <div key={`${sIdx}-${sUrl.slice(-16)}`} style={{ position: 'relative', width: '52px', height: '52px', flexShrink: 0 }}>
                              <img
                                src={sUrl}
                                alt={`sub-${sIdx + 1}`}
                                style={{ width: '52px', height: '52px', objectFit: 'cover', borderRadius: '8px', border: '1.5px solid #CBD5E1', display: 'block' }}
                              />
                              <button
                                type="button"
                                title="تعيين كصورة أساسية لهذا اللون"
                                onClick={() => handleSetVariantPrimaryImage(cIndex, sUrl)}
                                style={{
                                  position: 'absolute',
                                  bottom: '-5px',
                                  left: '-5px',
                                  width: '20px',
                                  height: '20px',
                                  borderRadius: '50%',
                                  border: '1.5px solid #FFF',
                                  background: '#D97706',
                                  color: '#FFF',
                                  fontSize: '0.65rem',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  cursor: 'pointer',
                                  padding: 0,
                                  boxShadow: '0 2px 4px rgba(0,0,0,0.2)'
                                }}
                              >
                                ★
                              </button>
                              <button
                                type="button"
                                title="حذف هذه الصورة الفرعية"
                                onClick={() => handleRemoveVariantImage(cIndex, sUrl)}
                                style={{
                                  position: 'absolute',
                                  top: '-6px',
                                  right: '-6px',
                                  width: '19px',
                                  height: '19px',
                                  borderRadius: '50%',
                                  border: '1.5px solid #FFF',
                                  background: '#DC2626',
                                  color: '#FFF',
                                  fontSize: '0.7rem',
                                  fontWeight: 900,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  cursor: 'pointer',
                                  padding: 0,
                                  boxShadow: '0 2px 4px rgba(0,0,0,0.2)'
                                }}
                              >
                                ×
                              </button>
                            </div>
                          ))}

                          <label
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '6px 11px',
                              borderRadius: '8px',
                              border: '1.5px dashed var(--burgundy)',
                              background: '#FFF5F7',
                              color: 'var(--burgundy)',
                              fontSize: '0.74rem',
                              fontWeight: 800,
                              cursor: 'pointer',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            <Plus size={14} />
                            <span>إضافة صور فرعية</span>
                            <input
                              type="file"
                              multiple
                              accept={IMAGE_FILE_ACCEPT}
                              style={{ display: 'none' }}
                              onChange={(e) => handleVariantSecondaryImagesUpload(cIndex, e)}
                            />
                          </label>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>
                            ✔️ اختر المقاسات المتوفرة وأدخل الكمية (Cochez les tailles en stock) :
                          </p>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() => handleSelectAllSizes(cIndex)}
                              style={{
                                padding: '4px 10px',
                                background: '#F1F5F9',
                                border: '1px solid #CBD5E1',
                                borderRadius: '6px',
                                fontSize: '0.72rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                                color: '#1E293B',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                                transition: 'all 0.15s ease'
                              }}
                              onMouseOver={(e) => { e.currentTarget.style.background = '#E2E8F0'; }}
                              onMouseOut={(e) => { e.currentTarget.style.background = '#F1F5F9'; }}
                            >
                              ✓ تحديد الكل (Tout sélectionner)
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeselectAllSizes(cIndex)}
                              style={{
                                padding: '4px 10px',
                                background: '#FFF5F5',
                                border: '1px solid #FEE2E2',
                                borderRadius: '6px',
                                fontSize: '0.72rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                                color: '#991B1B',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                                transition: 'all 0.15s ease'
                              }}
                              onMouseOver={(e) => { e.currentTarget.style.background = '#FEE2E2'; }}
                              onMouseOut={(e) => { e.currentTarget.style.background = '#FFF5F5'; }}
                            >
                              ✕ إلغاء الكل (Désélectionner)
                            </button>
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                          {(sizeSystem === 'shoes'
                            ? (() => {
                              const min = Math.min(Number(minPointure), Number(maxPointure)) || 36;
                              const max = Math.max(Number(minPointure), Number(maxPointure)) || 42;
                              const sizeKeys = Object.keys(variant.selectedSizes).filter(k => !isNaN(k) && k.trim() !== '').map(Number);
                              const finalMin = sizeKeys.length > 0 ? Math.min(min, ...sizeKeys) : min;
                              const finalMax = sizeKeys.length > 0 ? Math.max(max, ...sizeKeys) : max;
                              const arr = [];
                              for (let p = finalMin; p <= finalMax; p++) {
                                arr.push(String(p));
                              }
                              return arr;
                            })()
                            : sizeSystem === 'eu_numeric'
                              ? NUMERIC_CLOTHING_SIZES
                              : ALL_SIZES
                          ).map(size => {
                            const isChecked = variant.selectedSizes[size] !== undefined;
                            return (
                              <button
                                type="button"
                                key={size}
                                onClick={() => handleToggleSize(cIndex, size)}
                                style={{
                                  padding: '6px 12px',
                                  borderRadius: '6px',
                                  border: isChecked ? '2px solid var(--burgundy)' : '1px solid var(--border-light)',
                                  background: isChecked ? 'var(--rose-light)' : '#FAF8F5',
                                  fontWeight: 700,
                                  fontSize: '0.85rem',
                                  cursor: 'pointer'
                                }}
                              >
                                {isChecked ? '✅ ' : ''}{size}
                              </button>
                            );
                          })}
                        </div>

                        {/* Quantity Inputs for checked sizes */}
                        {Object.keys(variant.selectedSizes).length > 0 && (
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', background: '#F7F5F2', padding: '10px', borderRadius: '8px' }}>
                            {Object.entries(variant.selectedSizes).sort((a, b) => {
                              const numA = Number(a[0]);
                              const numB = Number(b[0]);
                              if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                              if (!isNaN(numA)) return -1;
                              if (!isNaN(numB)) return 1;
                              return ALL_SIZES.indexOf(a[0]) - ALL_SIZES.indexOf(b[0]);
                            }).map(([sz, qty]) => (
                              <div key={sz}>
                                <label style={{ fontSize: '0.75rem', fontWeight: 700 }}>Quantité ({sz}) :</label>
                                <input
                                  type="number"
                                  min="0"
                                  value={qty}
                                  onChange={(e) => handleSizeQtyChange(cIndex, sz, e.target.value)}
                                  className="form-input"
                                  style={{ padding: '6px', textAlign: 'center', fontWeight: 800 }}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ border: '2px dashed var(--border-light)', padding: '16px', borderRadius: '12px', background: '#FAF8F5' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                    <h4 style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--burgundy-dark)' }}>
                      🎨 ألوان المنتج (Couleurs disponibles)
                    </h4>
                    <button type="button" onClick={handleAddColor} className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: '0.8rem' }}>
                      <Plus size={14} /> إضافة لون آخر
                    </button>
                  </div>

                  {colorVariants.map((variant, cIndex) => {
                    const variantImgs = normalizeVariantImages(variant.image, variant.images);
                    const variantImg = variant.image || variantImgs[0] || '';
                    const secondaryImgs = variantImgs.filter(u => u !== variantImg);
                    return (
                      <div key={cIndex} style={{ background: 'white', padding: '14px', borderRadius: '10px', marginBottom: '14px', border: '1px solid var(--border-light)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
                        <span style={{ fontWeight: 800, color: 'var(--burgundy)' }}>#{cIndex + 1} اللون :</span>

                        {/* Primary Image Thumbnail & Selector */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {variantImg ? (
                            <div style={{ position: 'relative' }}>
                              <img src={variantImg} alt="variant" style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '8px', border: '2px solid var(--burgundy)' }} />
                              <span style={{ position: 'absolute', bottom: '-5px', left: '50%', transform: 'translateX(-50%)', background: 'var(--burgundy)', color: '#FFF', fontSize: '0.58rem', fontWeight: 800, padding: '1px 5px', borderRadius: '999px', whiteSpace: 'nowrap' }}>
                                أساسية
                              </span>
                            </div>
                          ) : (
                            <div style={{ width: '48px', height: '48px', borderRadius: '8px', background: '#E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.62rem', color: '#64748B' }}>
                              أساسية
                            </div>
                          )}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            {images.length > 0 && (
                              <select
                                value={variantImg}
                                onChange={(e) => handleColorImageChange(cIndex, e.target.value)}
                                style={{ fontSize: '0.75rem', padding: '2px 4px', borderRadius: '4px', border: '1px solid #CBD5E1', maxWidth: '118px' }}
                              >
                                <option value="">-- صورة أساسية --</option>
                                {images.map((imgUrl, iIdx) => (
                                  <option key={iIdx} value={imgUrl}>صورة #{iIdx + 1}</option>
                                ))}
                              </select>
                            )}
                            <label style={{ fontSize: '0.72rem', color: 'var(--burgundy)', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '2px' }}>
                              <Upload size={12} /> رفع صورة أساسية
                              <input type="file" accept={IMAGE_FILE_ACCEPT} style={{ display: 'none' }} onChange={(e) => handleVariantImageUpload(cIndex, e)} />
                            </label>
                          </div>
                        </div>

                        {/* Color Picker Box */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => openImageColorPicker(cIndex)}
                            style={{
                              width: '42px', height: '42px', borderRadius: '8px',
                              background: variant.colorHex || '#FFFFFF',
                              border: variant.colorHex ? '2px solid #334155' : '2px dashed #94A3B8',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              cursor: 'pointer'
                            }}
                          >
                            {!variant.colorHex && <Pipette size={18} color="#64748B" />}
                          </button>
                        </div>

                        <div style={{ flex: 1, minWidth: '160px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <input
                            type="text"
                            placeholder="اسم اللون (Ex: Rouge)..."
                            value={variant.color}
                            onChange={(e) => handleColorNameChange(cIndex, e.target.value)}
                            className="form-input"
                            style={{ flex: 1, padding: '6px 10px', fontWeight: 700 }}
                          />
                          {colorVariants.length > 1 && (
                            <button type="button" onClick={() => handleRemoveColor(cIndex)} style={{ background: 'none', border: 'none', color: '#D32F2F', cursor: 'pointer' }}>
                              <Trash2 size={18} />
                            </button>
                          )}
                        </div>
                        </div>

                        {/* Secondary Photos Strip (Gros) */}
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '8px 10px', background: '#FDFBFA', borderRadius: '8px', border: '1px dashed #E2D9D0' }}>
                          <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#64748B', marginLeft: '4px' }}>
                            🖼️ صور فرعية لهذا اللون ({secondaryImgs.length}):
                          </span>
                          {secondaryImgs.map((sUrl, sIdx) => (
                            <div key={`${sIdx}-${sUrl.slice(-16)}`} style={{ position: 'relative', width: '48px', height: '48px', flexShrink: 0 }}>
                              <img src={sUrl} alt={`sub-${sIdx + 1}`} style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '8px', border: '1.5px solid #CBD5E1', display: 'block' }} />
                              <button
                                type="button"
                                title="تعيين كصورة أساسية لهذا اللون"
                                onClick={() => handleSetVariantPrimaryImage(cIndex, sUrl)}
                                style={{ position: 'absolute', bottom: '-5px', left: '-5px', width: '19px', height: '19px', borderRadius: '50%', border: '1.5px solid #FFF', background: '#D97706', color: '#FFF', fontSize: '0.62rem', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}
                              >
                                ★
                              </button>
                              <button
                                type="button"
                                title="حذف هذه الصورة الفرعية"
                                onClick={() => handleRemoveVariantImage(cIndex, sUrl)}
                                style={{ position: 'absolute', top: '-6px', right: '-6px', width: '18px', height: '18px', borderRadius: '50%', border: '1.5px solid #FFF', background: '#DC2626', color: '#FFF', fontSize: '0.68rem', fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}
                              >
                                ×
                              </button>
                            </div>
                          ))}
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 10px', borderRadius: '8px', border: '1.5px dashed var(--burgundy)', background: '#FFF5F7', color: 'var(--burgundy)', fontSize: '0.73rem', fontWeight: 800, cursor: 'pointer' }}>
                            <Plus size={13} />
                            <span>إضافة صور فرعية</span>
                            <input type="file" multiple accept={IMAGE_FILE_ACCEPT} style={{ display: 'none' }} onChange={(e) => handleVariantSecondaryImagesUpload(cIndex, e)} />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="form-group">
                <label className="form-label">وصف المنتج (Description) - <span style={{ color: '#64748B', fontWeight: 600 }}>اختياري (Optionnel)</span></label>
                <textarea
                  rows="4"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="form-input"
                  style={{ minHeight: '100px', lineHeight: '1.6' }}
                  placeholder="وصف المنتج (اختياري)..."
                />
              </div>

              {stockMode === 'livraison' && (
                <div style={{ background: '#F8FAFC', padding: '16px', borderRadius: '12px', border: '1px solid var(--border-light)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <h4 style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--burgundy-dark)', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    🔗 منتجات مكملة (Produits complémentaires / Cross-sell)
                  </h4>
                  <p style={{ color: '#64748B', fontSize: '0.82rem', margin: 0 }}>
                    اختر المنتجات التي تود اقتراحها للزبائن ليشتروها مع هذا المنتج (مثل بلغة/حذاء مع بيجامة).
                  </p>

                  <input
                    type="text"
                    placeholder="ابحث عن منتج مكمل باسمه... (Rechercher)"
                    value={crossSellSearch}
                    onChange={(e) => setCrossSellSearch(e.target.value)}
                    className="form-input"
                    style={{ fontSize: '0.88rem', padding: '8px 12px' }}
                  />

                  {(() => {
                    const otherRetailProducts = (products || []).filter(p => {
                      if (!p) return false;
                      if (p.id === editingId) return false;
                      if (p.category && p.category.includes('__')) return false;
                      return true;
                    });
                    const filteredCrossSellProducts = otherRetailProducts.filter(p => {
                      const q = crossSellSearch.toLowerCase().trim();
                      if (!q) return true;
                      return p.title && p.title.toLowerCase().includes(q);
                    });

                    if (otherRetailProducts.length > 0) {
                      return (
                        <div style={{ maxHeight: '180px', overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: '8px', background: 'white', display: 'flex', flexDirection: 'column' }}>
                          {filteredCrossSellProducts.map(p => {
                            const isChecked = linkedProductIds.includes(p.id);
                            const firstImage = p.images?.[0] || p.image || '';

                            return (
                              <label
                                key={p.id}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '12px',
                                  padding: '8px 12px',
                                  borderBottom: '1px solid #F1F5F9',
                                  cursor: 'pointer',
                                  userSelect: 'none',
                                  margin: 0,
                                  background: isChecked ? '#FFF5F5' : 'transparent',
                                  transition: 'background 0.2s'
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                                  onChange={() => {
                                    if (isChecked) {
                                      setLinkedProductIds(prev => prev.filter(id => id !== p.id));
                                    } else {
                                      setLinkedProductIds(prev => [...prev, p.id]);
                                    }
                                  }}
                                />
                                {firstImage && (
                                  <img src={firstImage} alt={p.title} style={{ width: '36px', height: '36px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #E2E8F0' }} />
                                )}
                                <div style={{ flex: 1, fontSize: '0.88rem', fontWeight: isChecked ? 750 : 600, color: isChecked ? 'var(--burgundy-dark)' : '#334155' }}>
                                  {p.title}
                                </div>
                                <span style={{ fontSize: '0.82rem', color: '#64748B', fontWeight: 700, direction: 'ltr' }}>
                                  {formatPrice(p.price)} DA
                                </span>
                              </label>
                            );
                          })}
                          {filteredCrossSellProducts.length === 0 && (
                            <div style={{ padding: '20px', color: '#94A3B8', fontSize: '0.88rem', textAlign: 'center' }}>
                              لم يتم العثور على أي منتج يطابق البحث
                            </div>
                          )}
                        </div>
                      );
                    } else {
                      return (
                        <div style={{ padding: '16px', background: '#F1F5F9', borderRadius: '8px', color: '#64748B', fontSize: '0.88rem', textAlign: 'center' }}>
                          لا توجد منتجات أخرى في المخزن لربطها
                        </div>
                      );
                    }
                  })()}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="btn btn-primary"
                style={{ padding: '14px', fontSize: '1.05rem', justifyContent: 'center', opacity: isSubmitting ? 0.7 : 1 }}
              >
                <span>
                  {isSubmitting ? "⏳ جاري الحفظ..." : (editingId ? "💾 حفظ التعديلات (Enregistrer les modifications)" : "💾 حفظ المنتج في المخزون (Enregistrer dans le Stock)")}
                </span>
              </button>
            </form>
          </div>
        </div>
      )}

      <div className="animate-fade-up">
        {/* View Selection: Categories Grid vs Product List */}
        {(selectedViewCategory === null && searchQuery.trim() === '' && stockMode !== 'boutique') ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '20px' }}>
            {selectableCategories.map(cat => {
              const catMatchingProds = filteredProductsByMode.filter(p => {
                return getProductCategoryGroupId(p.category, categoriesList) === cat.id;
              });
              const count = catMatchingProds.length;
              const customImg = (typeof cat.image === 'string' && cat.image.trim() !== '' && !cat.image.includes('images.unsplash.com') && !cat.image.trim().startsWith('/categories/'))
                ? cat.image.trim()
                : '';
              const firstProd = catMatchingProds.find(p => (Array.isArray(p?.images) && p.images[0]) || p?.image || (Array.isArray(p?.colorVariants) && p.colorVariants.some(cv => cv?.image)));
              const resolvedThumb = customImg || firstProd?.images?.[0] || firstProd?.image || firstProd?.colorVariants?.find(cv => cv?.image)?.image || '';
              return (
                <div
                  key={cat.id}
                  onClick={() => setSelectedViewCategory(cat.id)}
                  style={{
                    background: 'white', padding: '24px', borderRadius: '16px', border: '1px solid var(--border-light)',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', cursor: 'pointer',
                    boxShadow: '0 4px 6px rgba(0,0,0,0.05)', transition: 'all 0.2s ease'
                  }}
                  onMouseOver={(e) => { e.currentTarget.style.transform = 'translateY(-4px)'; e.currentTarget.style.boxShadow = '0 8px 15px rgba(0,0,0,0.1)'; }}
                  onMouseOut={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 4px 6px rgba(0,0,0,0.05)'; }}
                >
                  <div style={{ width: '80px', height: '80px', borderRadius: '16px', overflow: 'hidden', border: '1px solid #E2E8F0', background: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {resolvedThumb ? (
                      <img src={resolvedThumb} alt={cat.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <Tag size={32} color="#800020" />
                    )}
                  </div>
                  <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-dark)', margin: 0, textAlign: 'center' }}>{cat.title}</h3>
                  <span style={{ background: '#F1F5F9', color: '#475569', padding: '4px 12px', borderRadius: '20px', fontSize: '0.85rem', fontWeight: 700 }}>
                    {count} منتجات
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <>
            {selectedViewCategory !== null && searchQuery.trim() === '' && (
              <div style={{ marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                  <button onClick={() => setSelectedViewCategory(null)} className="btn btn-secondary" style={{ padding: '8px 16px', background: '#F1F5F9', color: '#475569', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    ⬅️ رجوع للأقسام (Retour aux catégories)
                  </button>
                  <h3 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, color: 'var(--burgundy-dark)' }}>
                    {selectableCategories.find(c => c.id === selectedViewCategory)?.title}
                  </h3>
                </div>
                <button onClick={() => handleOpenNewForCategory(selectedViewCategory)} className="btn btn-primary" style={{ padding: '8px 16px', fontSize: '0.9rem' }}>
                  <Plus size={16} /> إضافة في هذا القسم
                </button>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: stockMode === 'boutique' ? 'repeat(auto-fill, minmax(160px, 1fr))' : 'repeat(auto-fill, minmax(340px, 1fr))', gap: '20px' }}>
              {filteredProductsByMode
                .filter(p => {
                  if (selectedViewCategory === null || searchQuery.trim() !== '') return true;
                  return getProductCategoryGroupId(p.category, categoriesList) === selectedViewCategory;
                })
                .filter(p => {
                  const q = searchQuery.toLowerCase().trim();
                  if (!q) return true;
                  return p.title.toLowerCase().includes(q) || (p.sku && String(p.sku).toLowerCase().includes(q)) || (p.barcode && String(p.barcode).toLowerCase().includes(q));
                })
                .map(p => stockMode === 'boutique' ? (
                  <div key={p.id} onClick={() => setQuickViewProduct(p)} style={{ background: 'white', borderRadius: '12px', border: '1px solid var(--border-light)', overflow: 'hidden', boxShadow: 'var(--shadow-sm)', display: 'flex', flexDirection: 'column', position: 'relative', cursor: 'pointer' }}>
                    <div style={{ position: 'relative', height: '140px' }}>
                      <img src={(p.images && p.images[0]) || p.image || ''} alt={p.title} style={{ width: '100%', height: '100%', objectFit: 'cover', backgroundColor: '#f3f4f6' }} />
                      <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 4 }}>
                        <button type="button" onClick={(e) => { e.stopPropagation(); handlePrintBarcodeDirectly(p); }} style={{ background: 'white', border: 'none', padding: 5, borderRadius: '50%', cursor: 'pointer', boxShadow: '0 2px 4px rgba(0,0,0,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title="Barcode">
                          <BarcodeIcon size={12} color="#4F46E5" />
                        </button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); handleOpenEdit(p); }} style={{ background: 'white', border: 'none', padding: 5, borderRadius: '50%', cursor: 'pointer', boxShadow: '0 2px 4px rgba(0,0,0,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title="Modifier">
                          <Edit2 size={12} color="#1565C0" />
                        </button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteModal({ isOpen: true, targetId: p.id, targetTitle: p.title }); }} style={{ background: 'white', border: 'none', padding: 5, borderRadius: '50%', cursor: 'pointer', boxShadow: '0 2px 4px rgba(0,0,0,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title="Supprimer">
                          <Trash2 size={12} color="#D32F2F" />
                        </button>
                      </div>
                    </div>
                    <div style={{ padding: '8px', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                      <h4 style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-dark)', margin: 0, textAlign: 'center', height: '36px', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', lineHeight: '1.2' }}>
                        {p.title}
                      </h4>
                    </div>
                  </div>
                ) : (
                  <div key={p.id} style={{
                    background: 'white',
                    borderRadius: '16px',
                    border: (stockMode === 'livraison' && isProductHiddenFromStore(p)) ? '1.5px dashed #FCA5A5' : '1px solid var(--border-light)',
                    overflow: 'hidden',
                    boxShadow: 'var(--shadow-sm)',
                    display: 'flex',
                    flexDirection: 'column',
                    opacity: (stockMode === 'livraison' && isProductHiddenFromStore(p)) ? 0.78 : 1,
                    transition: 'all 0.2s ease'
                  }}>
                    <div style={{ position: 'relative', height: '280px' }}>
                      <div className="hide-scrollbar" style={{ display: 'flex', overflowX: 'auto', scrollSnapType: 'x mandatory', width: '100%', height: '100%', scrollBehavior: 'smooth', WebkitOverflowScrolling: 'touch' }}>
                        {(p.images && p.images.length > 0 ? p.images : (p.image ? [p.image] : [])).map((img, idx) => (
                          <img key={idx} src={img} alt={`${p.title} ${idx + 1}`} style={{ minWidth: '100%', height: '100%', objectFit: 'cover', scrollSnapAlign: 'start', backgroundColor: '#f3f4f6' }} />
                        ))}
                      </div>
                      {stockMode === 'livraison' && isProductHiddenFromStore(p) && (
                        <span style={{
                          position: 'absolute',
                          top: 10,
                          left: 10,
                          background: 'rgba(220, 38, 38, 0.92)',
                          color: 'white',
                          padding: '4px 10px',
                          borderRadius: 20,
                          fontSize: '0.76rem',
                          fontWeight: 800,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          boxShadow: '0 2px 6px rgba(0,0,0,0.25)',
                          backdropFilter: 'blur(4px)'
                        }}>
                          <EyeOff size={12} color="#FFF" /> مخفي من المتجر
                        </span>
                      )}
                      <div style={{ position: 'absolute', top: 10, right: 10, display: 'flex', gap: 6 }}>
                        {stockMode === 'livraison' && (() => {
                          const prodPath = buildProductPath(p, categoriesList, filteredProductsByMode);
                          const isLocal = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
                          const storeHref = `${isLocal ? window.location.origin : 'https://www.pyjama-dz.net'}${prodPath}`;
                          return (
                            <>
                              <a
                                href={storeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (isProductHiddenFromStore(p)) {
                                    e.preventDefault();
                                    showToast('هذا المنتج مخفي حالياً من المتجر — انقر على أيقونة العين لإظهاره أولاً', 'info');
                                  }
                                }}
                                style={{
                                  background: 'white',
                                  border: '1px solid #FBCFE8',
                                  padding: 8,
                                  borderRadius: '50%',
                                  cursor: 'pointer',
                                  boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  textDecoration: 'none'
                                }}
                                title="فتح صفحة المنتج مباشرة في المتجر"
                              >
                                <ExternalLink size={16} color="#9F1239" />
                              </a>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); handleToggleProductVisibility(p); }}
                                style={{
                                  background: isProductHiddenFromStore(p) ? '#FEF2F2' : '#F0FDF4',
                                  border: isProductHiddenFromStore(p) ? '1px solid #FCA5A5' : '1px solid #86EFAC',
                                  padding: 8,
                                  borderRadius: '50%',
                                  cursor: 'pointer',
                                  boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center'
                                }}
                                title={isProductHiddenFromStore(p) ? "المنتج مخفي حالياً — انقر لإظهاره على المتجر للزبائن" : "المنتج ظاهر حالياً — انقر لإخفائه من المتجر للزبائن"}
                              >
                                {isProductHiddenFromStore(p) ? <EyeOff size={16} color="#DC2626" /> : <Eye size={16} color="#16A34A" />}
                              </button>
                            </>
                          );
                        })()}
                        <button type="button" onClick={() => handlePrintBarcodeDirectly(p)} style={{ background: 'white', border: 'none', padding: 8, borderRadius: '50%', cursor: 'pointer', boxShadow: '0 2px 6px rgba(0,0,0,0.2)' }} title="طباعة SKU / الكود">
                          <BarcodeIcon size={16} color="#4F46E5" />
                        </button>
                        <button type="button" onClick={() => handleOpenEdit(p)} style={{ background: 'white', border: 'none', padding: 8, borderRadius: '50%', cursor: 'pointer', boxShadow: '0 2px 6px rgba(0,0,0,0.2)' }} title="Modifier">
                          <Edit2 size={16} color="#1565C0" />
                        </button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteModal({ isOpen: true, targetId: p.id, targetTitle: p.title }); }} style={{ background: 'white', border: 'none', padding: 8, borderRadius: '50%', cursor: 'pointer', boxShadow: '0 2px 6px rgba(0,0,0,0.2)' }} title="Supprimer">
                          <Trash2 size={16} color="#D32F2F" />
                        </button>
                      </div>
                    </div>

                    <div style={{ padding: '16px', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                      <div>
                        <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-dark)', marginBottom: 6 }}>{p.title}</h3>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: 12 }}>
                          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            🏢 Fournisseur : <strong>{p.supplier || 'N/A'}</strong>
                          </span>
                          <span style={{ fontSize: '0.76rem', background: '#EEF2FF', color: '#4338CA', border: '1px solid #C7D2FE', padding: '2px 8px', borderRadius: '6px', fontWeight: 800, fontFamily: 'monospace', direction: 'ltr' }}>
                            SKU: {p.sku || p.barcode || 'غير محدد'}
                          </span>
                        </div>

                        {/* Colors & Sizes breakdown */}
                        {stockMode === 'gros' ? (
                          <div style={{ background: '#F1F5F9', padding: '10px', borderRadius: '8px', marginBottom: 14 }}>
                            <span style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--burgundy)' }}>📊 الألوان المتاحة وتكوين السيري :</span>
                            <div style={{ marginTop: 6, marginBottom: 8, display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#333' }}>🎨 الألوان:</span>
                              <div style={{ display: 'flex', gap: '4px' }}>
                                {getParsedColorVariants(p).map((cv, i) => (
                                  <div key={i} title={cv.color} style={{ width: '16px', height: '16px', borderRadius: '50%', background: cv.colorHex || '#CBD5E1', border: '1px solid #94A3B8' }} />
                                ))}
                              </div>
                            </div>
                            {(() => {
                              const descParts = (p.description || '').split('|||');
                              try {
                                const meta = descParts[1] ? JSON.parse(descParts[1]) : {};
                                if (meta.serieConfig && Object.keys(meta.serieConfig).length > 0) {
                                  return (
                                    <div style={{ fontSize: '0.8rem' }}>
                                      <span style={{ fontWeight: 700, color: '#333' }}>📦 السيري الواحدة تحتوي على:</span>
                                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                                        {Object.entries(meta.serieConfig).map(([sz, qty]) => (
                                          <span key={sz} style={{ background: 'white', border: '1px solid #CBD5E1', padding: '2px 6px', borderRadius: 4 }}>{sz}: <strong>{qty}</strong></span>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                }
                              } catch (e) { }
                              return null;
                            })()}
                          </div>
                        ) : (
                          <div style={{ background: '#FAF8F5', padding: '10px', borderRadius: '8px', marginBottom: 14 }}>
                            <span style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--burgundy)' }}>📊 المخزون الحالي حسب اللون والمقاس :</span>
                            {getParsedColorVariants(p).length === 0 ? (
                              <div style={{ fontSize: '0.8rem', color: '#94A3B8', marginTop: 6, fontStyle: 'italic' }}>
                                لا توجد مقاسات مسجلة (اضغط "Modifier" لتحديد المقاسات والألوان)
                              </div>
                            ) : (
                              getParsedColorVariants(p).map((cv, cIdx) => (
                                <div key={cIdx} style={{ marginTop: 8, borderTop: cIdx > 0 ? '1px dashed #DDD' : 'none', paddingTop: cIdx > 0 ? 6 : 0 }}>
                                  <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#333' }}>🎨 {cv.color} :</span>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                                    {Object.entries(cv.stock || {}).sort((a, b) => {
                                      const numA = Number(a[0]);
                                      const numB = Number(b[0]);
                                      if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                                      if (!isNaN(numA)) return -1;
                                      if (!isNaN(numB)) return 1;
                                      return ALL_SIZES.indexOf(a[0]) - ALL_SIZES.indexOf(b[0]);
                                    }).map(([sz, qty]) => (
                                      <div key={sz} style={{ display: 'flex', alignItems: 'center', gap: '3px', background: 'white', border: '1px solid #CBD5E1', padding: '3px 6px', borderRadius: 8, fontSize: '0.8rem', fontWeight: 700 }}>
                                        <span style={{ color: 'var(--burgundy-dark)', fontWeight: 800 }}>{sz} :</span>
                                        <button
                                          type="button"
                                          onClick={() => handleQuickQtyAdjust(p, cIdx, sz, -1)}
                                          style={{ background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '4px', width: '22px', height: '22px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 900, color: '#334155' }}
                                        >-</button>
                                        <input
                                          type="number"
                                          min="0"
                                          value={qty}
                                          onChange={(e) => handleDirectStockChange(p, cIdx, sz, e.target.value)}
                                          style={{
                                            width: '46px',
                                            padding: '2px 2px',
                                            fontSize: '0.85rem',
                                            fontWeight: 900,
                                            textAlign: 'center',
                                            borderRadius: '6px',
                                            border: '1.5px solid #94A3B8',
                                            background: '#F8FAFC',
                                            color: qty > 0 ? '#15803D' : '#DC2626'
                                          }}
                                        />
                                        <button
                                          type="button"
                                          onClick={() => handleQuickQtyAdjust(p, cIdx, sz, 1)}
                                          style={{ background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '4px', width: '22px', height: '22px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 900, color: '#334155' }}
                                        >+</button>
                                        <span style={{ fontSize: '0.72rem', color: '#64748B' }}>قطعة</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )))}
                          </div>
                        )}
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--border-light)', paddingTop: 12 }}>
                        <div>
                          {stockMode === 'gros' ? (
                            <>
                              <span style={{ fontSize: '0.92rem', fontWeight: 800, color: 'var(--burgundy)', display: 'block', direction: 'ltr' }}>
                                📦 الجملة : {formatPrice(p.price)} DA (سعر السيري الواحدة)
                              </span>
                              <span style={{ fontSize: '0.92rem', fontWeight: 800, color: '#4F46E5', display: 'block', direction: 'ltr' }}>
                                👑 جملة كبيرة : {p.oldPrice ? `${formatPrice(p.oldPrice)} DA` : '0 DA'} (من {(() => {
                                  const descParts = (p.description || '').split('|||');
                                  try {
                                    const meta = descParts[1] ? JSON.parse(descParts[1]) : {};
                                    return meta.minQtySuperGros || 5;
                                  } catch (e) { return 5; }
                                })()} سيريات)
                              </span>
                            </>
                          ) : (
                            <>
                              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', display: 'block', direction: 'ltr' }}>Achat : {p.purchasePrice ? `${formatPrice(p.purchasePrice)} DA` : 'N/A'}</span>
                              <span style={{ fontSize: '1.15rem', fontWeight: 900, color: 'var(--burgundy)', direction: 'ltr' }}>Vente : {formatPrice(p.price)} DA</span>
                            </>
                          )}
                        </div>
                        <button onClick={() => handleOpenEdit(p)} className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: '0.85rem' }}>
                          <Edit2 size={14} /> Modifier
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          </>
        )}
      </div>

      {/* Gradient Color Palette Modal */}
      {activeColorPickerIndex !== null && (
        <ColorPaletteModal
          initialColor={colorVariants[activeColorPickerIndex]?.colorHex || pickerHoveredColor || '#800020'}
          onSelect={(pickedHex) => {
            handleColorHexChange(activeColorPickerIndex, pickedHex);
            setActiveColorPickerIndex(null);
          }}
          onClose={() => setActiveColorPickerIndex(null)}
        />
      )}

      {/* Quick View Product Details Modal */}
      {activeQuickViewProduct && (() => {
        const quickViewProduct = activeQuickViewProduct;
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: '16px' }}>
            <div className="hide-scrollbar" style={{ background: 'white', borderRadius: '24px', padding: '24px', maxWidth: '650px', width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '20px', boxShadow: '0 20px 40px rgba(0,0,0,0.25)', position: 'relative' }}>

              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #E2E8F0', paddingBottom: '12px' }}>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--burgundy-dark)', margin: 0 }}>
                  🔍 تفاصيل المنتج (Détails du Produit)
                </h3>
                <button type="button" onClick={() => setQuickViewProduct(null)} style={{ background: '#F1F5F9', border: 'none', cursor: 'pointer', padding: '6px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <X size={20} color="#64748B" />
                </button>
              </div>

              {/* Content layout */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '20px' }}>

                {/* Left: Product Images */}
                <div>
                  <div style={{ borderRadius: '16px', overflow: 'hidden', border: '1px solid #E2E8F0', height: '220px', background: '#F8FAFC' }}>
                    <img
                      src={(quickViewProduct.images && quickViewProduct.images[0]) || quickViewProduct.image || ''}
                      alt={quickViewProduct.title}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  </div>
                  {/* Images grid if multiple */}
                  {quickViewProduct.images && quickViewProduct.images.length > 1 && (
                    <div style={{ display: 'flex', gap: '8px', marginTop: '10px', overflowX: 'auto', paddingBottom: '4px' }}>
                      {quickViewProduct.images.map((img, idx) => (
                        <img
                          key={idx}
                          src={img}
                          alt=""
                          style={{ width: '50px', height: '50px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #E2E8F0', flexShrink: 0 }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Right: Info */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <h4 style={{ fontSize: '1.15rem', fontWeight: 900, color: '#1E293B', margin: 0 }}>
                    {quickViewProduct.title}
                  </h4>

                  <div style={{ background: '#F8FAFC', padding: '12px', borderRadius: '12px', fontSize: '0.88rem', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div>🏷️ الصنف: <strong>{(() => {
                      const cleanCat = quickViewProduct.category ? quickViewProduct.category.replace(`${stockMode}__`, '') : '';
                      const catObj = categoriesList.find(c => c && c.id === cleanCat);
                      return `${catObj?.icon || '📦'} ${catObj?.title || cleanCat.toUpperCase()}`;
                    })()}</strong></div>
                    <div>🏢 المورد: <strong>{quickViewProduct.supplier || 'N/A'}</strong></div>
                    <div>🏷️ SKU: <strong style={{ color: '#4F46E5', fontFamily: 'monospace', letterSpacing: '0.5px', direction: 'ltr', display: 'inline-block' }}>{quickViewProduct.sku || quickViewProduct.barcode || 'غير محدد'}</strong></div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div style={{ background: '#FFF7ED', padding: '10px', borderRadius: '12px', textAlign: 'center', border: '1px solid #FED7AA' }}>
                      <span style={{ fontSize: '0.75rem', color: '#C2410C', display: 'block', fontWeight: 700 }}>سعر البيع (Vente)</span>
                      <strong style={{ fontSize: '1.1rem', color: 'var(--burgundy)', fontWeight: 900, direction: 'ltr', display: 'inline-block' }}>{formatPrice(quickViewProduct.price)} DA</strong>
                    </div>
                    {!quickViewProduct.category?.startsWith('boutique__') && quickViewProduct.purchasePrice ? (
                      <div style={{ background: '#F0FDF4', padding: '10px', borderRadius: '12px', textAlign: 'center', border: '1px solid #BBF7D0' }}>
                        <span style={{ fontSize: '0.75rem', color: '#166534', display: 'block', fontWeight: 700 }}>سعر الشراء (Achat)</span>
                        <strong style={{ fontSize: '1.1rem', color: '#15803D', fontWeight: 900, direction: 'ltr', display: 'inline-block' }}>{formatPrice(quickViewProduct.purchasePrice)} DA</strong>
                      </div>
                    ) : (
                      <div style={{ background: '#F8FAFC', padding: '10px', borderRadius: '12px', textAlign: 'center', border: '1px solid #E2E8F0' }}>
                        <span style={{ fontSize: '0.75rem', color: '#64748B', display: 'block', fontWeight: 700 }}>سعر الشراء</span>
                        <strong style={{ fontSize: '1.1rem', color: '#475569', fontWeight: 900, direction: 'ltr', display: 'inline-block' }}>{quickViewProduct.purchasePrice ? `${formatPrice(quickViewProduct.purchasePrice)} DA` : '0 DA'}</strong>
                      </div>
                    )}
                  </div>
                </div>

              </div>

              {/* Color & Sizes breakdown */}
              <div style={{ background: '#FAF8F5', padding: '16px', borderRadius: '16px', border: '1px solid #F5EBE6' }}>
                <h5 style={{ margin: '0 0 10px 0', fontSize: '0.92rem', fontWeight: 800, color: 'var(--burgundy-dark)', borderBottom: '1px dashed #E2E8F0', paddingBottom: '6px' }}>
                  📊 المخزون والكميات الحالية حسب اللون والمقاس :
                </h5>
                {getParsedColorVariants(quickViewProduct).map((cv, cIdx) => (
                  <div key={cIdx} style={{ marginTop: 8, borderTop: cIdx > 0 ? '1px dashed #DDD' : 'none', paddingTop: cIdx > 0 ? 8 : 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: cv.colorHex || '#CBD5E1', display: 'inline-block', border: '1px solid #94A3B8' }} />
                      <span style={{ fontSize: '0.88rem', fontWeight: 700, color: '#1E293B' }}>🎨 {cv.color} :</span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                      {Object.entries(cv.stock || {}).map(([sz, qty]) => (
                        <div key={sz} style={{ display: 'flex', alignItems: 'center', gap: '3px', background: 'white', border: '1px solid #CBD5E1', padding: '3px 6px', borderRadius: 8, fontSize: '0.8rem', fontWeight: 700 }}>
                          <span style={{ color: 'var(--burgundy-dark)', fontWeight: 800 }}>{sz} :</span>
                          <button
                            type="button"
                            onClick={() => handleQuickQtyAdjust(quickViewProduct, cIdx, sz, -1)}
                            style={{ background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '4px', width: '22px', height: '22px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 900, color: '#334155' }}
                          >-</button>
                          <input
                            type="number"
                            min="0"
                            value={qty}
                            onChange={(e) => handleDirectStockChange(quickViewProduct, cIdx, sz, e.target.value)}
                            style={{
                              width: '46px',
                              padding: '2px 2px',
                              fontSize: '0.85rem',
                              fontWeight: 900,
                              textAlign: 'center',
                              borderRadius: '6px',
                              border: '1.5px solid #94A3B8',
                              background: '#F8FAFC',
                              color: qty > 0 ? '#15803D' : '#DC2626'
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => handleQuickQtyAdjust(quickViewProduct, cIdx, sz, 1)}
                            style={{ background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '4px', width: '22px', height: '22px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 900, color: '#334155' }}
                          >+</button>
                          <span style={{ fontSize: '0.72rem', color: '#64748B' }}>قطعة</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Description */}
              {(() => {
                const descParts = (quickViewProduct.description || '').split('|||');
                const mainDesc = descParts[0] || '';
                if (mainDesc.trim()) {
                  return (
                    <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '12px' }}>
                      <h5 style={{ margin: '0 0 6px 0', fontSize: '0.88rem', fontWeight: 800, color: '#475569' }}>وصف المنتج (Description):</h5>
                      <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748B', lineHeight: '1.6', whiteSpace: 'pre-line', wordBreak: 'break-word' }}>{mainDesc}</p>
                    </div>
                  );
                }
                return null;
              })()}

              {/* Footer Buttons */}
              <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid #E2E8F0', paddingTop: '16px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={() => {
                    setQuickViewProduct(null);
                    handleOpenEdit(quickViewProduct);
                  }}
                  className="btn btn-primary"
                  style={{ padding: '10px 20px', fontSize: '0.9rem' }}
                >
                  ✏️ تعديل المنتج (Modifier)
                </button>
                <button
                  type="button"
                  onClick={() => setQuickViewProduct(null)}
                  className="btn btn-secondary"
                  style={{ padding: '10px 20px', fontSize: '0.9rem', background: '#F1F5F9', border: 'none', color: '#475569' }}
                >
                  إغلاق (Fermer)
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      <ConfirmModal
        isOpen={deleteModal.isOpen}
        title="تأكيد حذف المنتج"
        message={`هل أنت متأكد من رغبتك في حذف بيجاما/منتج "${deleteModal.targetTitle}" نهائياً من المخزون؟`}
        confirmText="نعم، حذف المنتج"
        cancelText="تراجع وإلغاء"
        onConfirm={() => {
          if (deleteModal.targetId) {
            onDeleteProduct(deleteModal.targetId);
            setDeleteModal({ isOpen: false, targetId: null, targetTitle: '' });
          }
        }}
        onClose={() => setDeleteModal({ isOpen: false, targetId: null, targetTitle: '' })}
      />
    </>
  );
}
