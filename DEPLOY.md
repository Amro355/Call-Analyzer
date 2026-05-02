# دليل نشر Callyzer على سرفر Ubuntu

## المتطلبات

### جهاز التطوير (الذي تبني منه)
- pnpm 9+ (لتشغيل `deploy-build.sh`)
- Node.js 20+

### السرفر (Ubuntu)
- Ubuntu 22.04 LTS أو أحدث
- **Node.js 20+ فقط** — لا حاجة لـ pnpm على السرفر (node_modules محزومة مع الـ build)
- Nginx
- مستخدم نظام `callyzer` (للتشغيل الآمن)

```bash
# على السرفر: تثبيت Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# على السرفر: تثبيت Nginx
sudo apt install -y nginx

# على السرفر: إنشاء مستخدم النظام
sudo useradd -r -s /bin/false callyzer

# على السرفر: إنشاء مجلدات العمل
sudo mkdir -p /opt/callyzer/{api-server,dashboard,data}
sudo chown -R callyzer:callyzer /opt/callyzer
```

---

## 1. بناء المشروع

على جهاز التطوير (الـ monorepo):

```bash
# من جذر المشروع
bash scripts/deploy-build.sh
```

هذا ينتج مجلد `deploy-dist/` يحتوي على:
- `api-server/` — سيرفر Node.js مع `node_modules` مُحزومة (لا حاجة لـ npm install)
- `dashboard/` — ملفات ستاتيك للـ Dashboard
- `deploy/` — ملفات إعداد Nginx و systemd
- `.env.example` — نموذج متغيرات البيئة

---

## 2. نسخ الملفات إلى السرفر

```bash
# API server (self-contained — node_modules محزومة، لا حاجة لـ npm install)
rsync -av --delete deploy-dist/api-server/ user@YOUR_SERVER:/opt/callyzer/api-server/

# Dashboard (ملفات ستاتيك)
rsync -av --delete deploy-dist/dashboard/ user@YOUR_SERVER:/opt/callyzer/dashboard/

# ملفات إعداد Nginx و systemd و env template
rsync -av deploy-dist/deploy/         user@YOUR_SERVER:/opt/callyzer/deploy/
rsync -av deploy-dist/.env.example    user@YOUR_SERVER:/opt/callyzer/.env.example
```

---

## 3. إعداد متغيرات البيئة

```bash
sudo cp deploy/.env.example /opt/callyzer/.env
sudo nano /opt/callyzer/.env
```

الحقول الأساسية التي يجب تعبئتها:

| المتغير | الوصف |
|---|---|
| `PORT` | بورت الـ API (افتراضي: 4000) |
| `DB_PATH` | مسار قاعدة البيانات (افتراضي: `/opt/callyzer/data/calls.db`) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | محتوى ملف Service Account لـ Google Sheets |
| `NODE_ENV` | اضبطه على `production` |

```bash
sudo chown root:callyzer /opt/callyzer/.env
sudo chmod 640 /opt/callyzer/.env
```

---

## 4. إعداد Google Service Account (لـ Google Sheets)

1. افتح [Google Cloud Console](https://console.cloud.google.com/)
2. أنشئ مشروعاً جديداً أو استخدم مشروعاً موجوداً
3. فعّل **Google Sheets API**:
   - من القائمة: APIs & Services → Library → ابحث عن "Google Sheets API" → Enable
4. أنشئ Service Account:
   - من القائمة: IAM & Admin → Service Accounts → Create Service Account
   - اسمه مثلاً: `callyzer-sheets`
5. أنشئ مفتاح JSON:
   - انقر على الـ Service Account → Keys → Add Key → JSON
   - احفظ الملف
6. الصق محتوى ملف JSON كاملاً في متغير `GOOGLE_SERVICE_ACCOUNT_JSON` في ملف `.env`

> **ملاحظة:** عند تصدير مكالمة لأول مرة، سيتم إنشاء جدول بيانات جديد تلقائياً في Google Drive
> الخاص بحساب الـ Service Account. لمشاركته معك، شارك رابط الجدول يدوياً أو أضف بريدك الإلكتروني
> في إعدادات الجدول.

---

## 5. إعداد systemd service

```bash
sudo cp deploy/callyzer-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable callyzer-api
sudo systemctl start callyzer-api

# التحقق
sudo systemctl status callyzer-api
sudo journalctl -u callyzer-api -f
```

---

## 6. إعداد Nginx

```bash
# انسخ إعداد Nginx
sudo cp deploy/nginx.conf /etc/nginx/sites-available/callyzer

# عدّل YOUR_DOMAIN بعنوان السرفر أو الدومين
sudo nano /etc/nginx/sites-available/callyzer

# فعّل الإعداد
sudo ln -s /etc/nginx/sites-available/callyzer /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

---

## 7. ربط تطبيق الموبايل (APK) بالسرفر الجديد

عند بناء الـ APK عبر EAS، استخدم `EXPO_PUBLIC_API_URL` ليشير مباشرةً إلى عنوان سرفرك.
هذا المتغير يأخذ الأولوية على `EXPO_PUBLIC_DOMAIN` المستخدم في Replit.

```bash
# في مجلد artifacts/callyzer-mobile
EXPO_PUBLIC_API_URL=https://YOUR_DOMAIN npx eas-cli@latest build \
  --platform android \
  --profile preview \
  --clear-cache
```

أو أضف ملف `.env.production` في `artifacts/callyzer-mobile/`:

```
EXPO_PUBLIC_API_URL=https://YOUR_DOMAIN
```

> **ملاحظة:** يمكن للمستخدم تغيير عنوان السرفر يدوياً من داخل التطبيق في شاشة الإعداد،
> وهذا يتجاوز القيمة الافتراضية المبنية في الـ APK.

---

## 8. التحقق من الإعداد

```bash
# API يعمل؟
curl http://YOUR_DOMAIN/api/healthz

# Dashboard يفتح؟
curl -I http://YOUR_DOMAIN

# سجلات الـ API
sudo journalctl -u callyzer-api --since "1 hour ago"
```

---

## تحديث المشروع

```bash
# 1. ابنِ النسخة الجديدة (ينتج deploy-dist/ محدّثاً)
bash scripts/deploy-build.sh

# 2. انسخ الملفات المُحدَّثة إلى السرفر
rsync -av --delete deploy-dist/api-server/ user@YOUR_SERVER:/opt/callyzer/api-server/
rsync -av --delete deploy-dist/dashboard/  user@YOUR_SERVER:/opt/callyzer/dashboard/

# 3. أعد تشغيل الخدمة
ssh user@YOUR_SERVER "sudo systemctl restart callyzer-api"

# 4. تحقق من أن كل شيء يعمل
curl http://YOUR_DOMAIN/api/healthz
```

---

## ملاحظات أمنية

- ضبط جدار الحماية: افتح البورت 80 و 443 فقط للعموم، وأغلق البورت 4000 خارجياً
- استخدم HTTPS مع Let's Encrypt: `sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx -d YOUR_DOMAIN`
- لا تشارك ملف `.env` أو محتوى `GOOGLE_SERVICE_ACCOUNT_JSON` مع أحد
