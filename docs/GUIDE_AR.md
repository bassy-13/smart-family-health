# دليل المشروع: Smart Family Health (CSE251 Bonus)

الملف ده بيشرح 4 حاجات: **(1)** اتعمل إزاي، **(2)** تشغله إزاي، **(3)** الـ Deployment بالتفصيل، **(4)** تعمل الديمو فيديو إزاي (مع سكريبت جاهز).

---

## 1) إيه اللي اتعمل (وإزاي بيغطي الـ Rubric)

| البند في البونس | اللي اتعمل |
|---|---|
| **Frontend (10)** | Single-page app (HTML/CSS/JS بدون build) فيها حوالي 25 صفحة لـ 7 أنواع مستخدمين، وكل صفحة بتكلم الـ backend عن طريق `fetch` (ملف `public/js/api.js`). |
| **Backend (10)** | REST API بـ Node.js + Express، حوالي 100 endpoint، بتغطي كل الـ use cases الرئيسية في الـ proposal (الأدوية، المواعيد، الـ check-in، النشاط، الجروح، المستندات، الأعراض، خطة الرعاية، الأجهزة، SOS، الـ flags الطبية، الجراحة، الأدمن). |
| **Database (10)** | قاعدة بيانات حقيقية (SQLite محلياً / Turso على الإنترنت) فيها 35 جدول. كل حاجة بتتحفظ وتتقري منها. مفيش أي بيانات ثابتة في الكود. |
| **Deployment (20)** | Render (للموقع) + Turso (لقاعدة البيانات) + GitHub. كله مجاني. الشرح في القسم 3. |
| **Demo Video (20)** | سكريبت كامل في القسم 4. |

### الأدوار السبعة
Patient، Elderly user، Parent/Guardian، Doctor، Surgeon، Home nurse، Hospital admin.
(الـ Caregiver مش دور منفصل: هو أي مستخدم عيلة المريض إداله صلاحية، زي Mona مع Hassan. والـ Clinical Supervisor اتدمج في سجل القرارات `Decision history` بتاع الدكتور والجراح.)

### أهم الـ features حسب الـ subsystem في تقرير PM1
- **Family Care:** profiles للأطفال + التطعيمات، جدول الأدوية بتذكيرات، المواعيد مع حجز slots وmنع التعارض.
- **Elderly Monitoring:** daily check-in، لو اتفوّت بيبعت تنبيه + SMS للـ caregiver، ومراقبة النشاط (سقوط، خمول، خطوات قليلة).
- **Wound Monitoring:** تسجيل جرح + صور بالتاريخ (timeline).
- **Medical Documents:** رفع PDF/PNG/JPG (حد أقصى 2MB، وبيرفض أي نوع تاني)، بحث، تحميل.
- **Symptoms + Vitals:** تسجيل أعراض بشدة 1-10 وقياسات حيوية، وفلترة بالتاريخ.
- **Care Plan:** الدكتور بيكتب تعليمات وأهداف (مثلاً الضغط الانقباضي ≤ 130) والنظام بيحسب نسبة التقدم لوحده.
- **Devices:** ربط جهاز (محاكاة)، استيراد قياسات، تنبيه لو الاتصال اتقطع.
- **Emergency SOS:** جهات اتصال طوارئ بأولوية، ومشاركة الموقع لمن سمحت له بس، وتأكيد وصول، وإيقاف المشاركة عند الحل.
- **Consent & Audit:** المريض بيدي/يغيّر/يسحب صلاحية لشخص أو مستشفى (ولفئات بيانات محددة)، وفيه سجل بكل مرة حد فتح السجل (حتى المحاولات المرفوضة).
- **Clinical Decision Support:** قواعد واضحة (ضغط، حرارة، نبض، أكسجين، أعراض شديدة، اتجاه صاعد) بتطلّع flag فيه السبب والأولوية، والدكتور بيراجع ويسجّل قراره وسببه، أو يعمل مهمة متابعة أو موعد مستعجل.
- **Surgical Recovery:** الجراح بيفعّل Post-Surgery Mode، المريض بيسجل الألم، لو الألم فوق الحد 3 مرات ورا بعض يطلع flag عالي للجراح، تمارين تأهيل ونسبة التزام 7 أيام، وزيارات الممرضة.
- **Administration:** الأدمن بيعمل حسابات للدكتور/الجراح/الممرضة ويربطهم بالمرضى (بس المرضى اللي ادّوا المستشفى صلاحية).

---

## 2) إزاي تشغله على جهازك

المطلوب: **Node.js 20 أو أحدث** (حمّله من nodejs.org).

```bash
cd smart-family-health
npm install
npm start
```
افتح **http://localhost:3000**. أول مرة بيعمل ملف قاعدة بيانات `data/app.db` ويحمّل بيانات تجريبية لوحده.

- `npm run seed` : يمسح كل حاجة ويحمّل البيانات التجريبية من الأول (مفيد قبل التسجيل).
- `npm test` : بيشغّل 109 اختبار على الـ API كله.

### حسابات التجربة (الباسورد للكل: `Passw0rd!`)
في شاشة الدخول على اليمين أزرار، لو دوست على أي دور بيملا الفورم لوحده.

| الدور | الإيميل | تلاقي عنده إيه |
|---|---|---|
| Patient | sara@demo.com | عملية استئصال زائدة، Recovery mode، جرح بصور، مستندات |
| Elderly | hassan@demo.com | ضغط عالي، check-in، SOS، أجهزة، flag |
| Parent | mona@demo.com | ابنها Youssef + بتتابع بابا Hassan |
| Doctor | dr.omar@demo.com | الـ flags والـ trends وخطط الرعاية |
| Surgeon | dr.layla@demo.com | الجراحة والتأهيل |
| Nurse | nurse.nour@demo.com | زيارات منزلية |
| Admin | admin@demo.com | الموظفين والتعيينات وسجل الـ SMS |

---

## 3) إزاي اتبنى (علشان تشرحه في الفيديو)

### 3.1 الفكرة العامة (3 طبقات)
```
المتصفح (public/)  ──fetch JSON──►  السيرفر (server/)  ──SQL──►  قاعدة البيانات
 صفحات + JavaScript                 Express + قواعد العمل           35 جدول
```
- **المتصفح** بيعرض الصفحات ويبعت طلبات HTTP للـ API ومعاه Token.
- **السيرفر** بيتأكد إنك مسجّل دخول، وإن صلاحيتك تسمح، ويتحقق من البيانات، وبعدين يقرأ/يكتب في الـ DB.
- **الـ DB** هي المصدر الوحيد للحقيقة.

### 3.2 رحلة طلب واحد: "الأم بتضيف دواء"
1. `public/js/pages/family.js` فورم Add medication ← بتنادي `post('/profiles/5/medications', {...})`.
2. `public/js/api.js` بيضيف `Authorization: Bearer <token>` ويبعت الطلب.
3. `server/index.js` ← `authenticate` (في `lib/auth.js`) بيفك الـ JWT ويحمّل المستخدم.
4. `routes/family.js` ← `guard('manage','medications')` (في `lib/access.js`) بيسأل: هل المستخدم ده owner أو عنده grant بمستوى manage على الملف ده وفي فئة medications؟ لو لأ يرجّع 403 **ويسجّل المحاولة في audit_logs**.
5. الـ route بيتحقق من المدخلات (الاسم، الجرعة، صيغة الأوقات HH:MM) ← لو غلط يرجّع 400 برسالة.
6. `run('INSERT INTO medications ...')` ← بيتخزن في الـ DB.
7. `lib/scheduler.js` (شغال كل 30 ثانية) بيولّد الجرعات `dose_logs` ويبعت تذكير للمريض والـ caregivers، ولو الجرعة ما اتأكدتش خلال المدة بيعمل تصعيد (Notification + SMS) ويعلّمها Missed.

### 3.3 الملفات المهمة (للشرح في الفيديو)
| الملف | بيعمل إيه |
|---|---|
| `server/index.js` | بيشغّل Express، يركّب الـ routes، ويعمل error handler واحد، ويشغّل الـ scheduler. |
| `server/db.js` | الاتصال بالـ DB (محلي أو Turso حسب الـ environment variables). |
| `server/schema.js` | كل جداول الـ DB (CREATE TABLE) مقسّمة حسب الـ subsystems. |
| `server/lib/auth.js` | JWT + حماية الأدوار + منع محاولات الدخول المتكررة. الباسوردات متخزنة bcrypt hash. |
| `server/lib/access.js` | **قلب الخصوصية**: مين يشوف ملف مين (owner / grant / موظف مستشفى لازم يكون معيّن + المريض معطي المستشفى صلاحية) + سجل الـ audit. |
| `server/lib/rules.js` | قواعد الـ flags الطبية (شفافة، مش مجرد "AI" غامض) ومنع تكرار نفس الـ flag. |
| `server/lib/scheduler.js` | التذكيرات والتصعيد وفحص الـ check-in الفايت. |
| `server/lib/notify.js` | الإشعارات + بوابة SMS المحاكاة (بتسجل في جدول `sms_log`). |
| `server/routes/*.js` | ملف لكل subsystem. |
| `public/js/main.js` | الـ shell والـ router وقائمة الصفحات حسب الدور. |

### 3.4 أمان (نقاط حلوة تقولها)
- Parameterized SQL في كل مكان (حماية من SQL injection).
- الباسورد bcrypt، والجلسة JWT بتنتهي بعد 12 ساعة.
- كل صفحة بتتحمي في الـ **backend** مش في الـ frontend بس: لو حاولت تفتح ملف مش بتاعك بتاخد 403 حتى لو عرفت الـ URL.
- التحقق من الملفات المرفوعة (النوع والحجم) في السيرفر.

---

## 4) الـ Deployment مفهوم ومشروح

### إيه معنى Deployment؟
دلوقتي الموقع شغال على جهازك بس (`localhost`)، محدش غيرك يقدر يفتحه. الـ Deployment معناه إنك تحط الكود على **سيرفر على الإنترنت** شغال 24 ساعة وليه لينك عام (زي `https://smart-family-health.onrender.com`) أي حد يفتحه من أي مكان.

### ليه محتاجين حاجتين مش حاجة واحدة؟
| الحاجة | بتعمل إيه | الخدمة المجانية |
|---|---|---|
| **GitHub** | بيخزّن الكود، وRender بيسحب منه | github.com |
| **Render** | بيشغّل كود السيرفر (Node.js) وبيدّيك اللينك والـ HTTPS | render.com |
| **Turso** | بيخزّن البيانات (قاعدة بيانات SQLite على الإنترنت) | turso.tech |

**ليه Turso مش ملف الـ DB عادي؟** السيرفرات المجانية بتاعة Render بتمسح الـ filesystem كل ما السيرفر ينام أو يتعمله إعادة تشغيل. لو كانت الداتا في ملف على السيرفر هتضيع. علشان كده الداتا لازم تتخزن في خدمة قاعدة بيانات خارجية ثابتة. وإنت مش هتغيّر أي كود: نفس الكود بيستخدم ملف محلي لو مفيش متغيرات، وبيتوصل بـ Turso لو حطيت المتغيرين.

### الخطوات بالترتيب

**الخطوة 1: ارفع المشروع على GitHub**
```bash
cd smart-family-health
git init
git add .
git commit -m "Smart Family Health"
git branch -M main
# اعمل repository جديد فاضي على github.com (اسمه smart-family-health) وبعدين:
git remote add origin https://github.com/<اسمك>/smart-family-health.git
git push -u origin main
```
> الـ `.gitignore` جاهز وبيمنع رفع `node_modules` و`data/` و`.env`. **متحطش أي باسورد أو token في الكود.**

**الخطوة 2: اعمل قاعدة بيانات Turso**
1. ادخل turso.tech واعمل حساب (ممكن بحساب GitHub).
2. اعمل Database جديدة (اسمها مثلاً `sfh`)، واختار أقرب Region.
3. خد منها قيمتين:
   - **Database URL**: شكله `libsql://sfh-yourname.turso.io`
   - **Auth Token**: من صفحة الـ database اضغط Create/Generate token.
4. (بديل بالـ CLI) `turso db create sfh` ثم `turso db show sfh --url` ثم `turso db tokens create sfh`.

**الخطوة 3: اعمل Web Service على Render**
1. ادخل render.com، سجّل بحساب GitHub، واضغط **New + ← Web Service**.
2. اختار الـ repository بتاعك.
3. الإعدادات:
   - Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance type: **Free**
4. في **Environment Variables** ضيف:

| Key | Value |
|---|---|
| `TURSO_DATABASE_URL` | اللينك اللي خدته من Turso |
| `TURSO_AUTH_TOKEN` | الـ token |
| `JWT_SECRET` | أي نص عشوائي طويل (20+ حرف) |
| `APP_TZ` | `Africa/Cairo` |
| `NODE_VERSION` | `22` |

5. اضغط **Create Web Service**. استنى 2-4 دقايق لحد ما الحالة تبقى **Live**.
6. افتح اللينك. **أول تشغيل** السيرفر هيعمل الجداول في Turso ويحمّل البيانات التجريبية لوحده (لأن الـ DB فاضية)، يعني تقدر تدخل على طول بحسابات الديمو.

> الملف `render.yaml` موجود لو حبيت تعمل الإعداد بـ "Blueprint" بضغطة واحدة.

**الخطوة 4: اتأكد إن كل حاجة شغالة**
- افتح `https://<اسمك>.onrender.com/api/health` لازم يرجّع `{"ok":true}`.
- سجّل دخول بـ sara@demo.com وضيف دواء، وبعدين افتح Turso وشوف الصف اتضاف (ده نفس اللي هتعمله في الفيديو).

### تحديث الموقع بعد أي تعديل
```bash
git add . && git commit -m "fix" && git push
```
Render بيعيد النشر لوحده كل ما تعمل push.

### مشاكل ممكن تقابلك (ولازم تعرفها قبل الديمو)
1. **الموقع بطيء في أول فتحة:** Render المجاني بينام بعد حوالي 15 دقيقة من عدم الاستخدام، وأول طلب بعد كده بياخد حوالي دقيقة يصحّيه. **قبل التسجيل وقبل ما الدكتور يقيّم افتح اللينك بـ 2-3 دقايق** عشان يكون صاحي. (ممكن تستخدم خدمة ping مجانية زي UptimeRobot تفتح `/api/health` كل 10 دقايق.)
2. **التذكيرات (scheduler):** شغالة طول ما السيرفر صاحي. لو نام مش هتشتغل لحد ما يصحى، فللديمو استخدم زرار "Check due reminders now" في صفحة Notifications.
3. **بيانات الديمو اتبوّظت؟** امسح الجداول من Turso أو اعمل database جديدة وغيّر المتغيرين، السيرفر هيعيد تحميل البيانات.
4. **رسالة Application failed:** افتح Logs في Render. أشهر سبب: متغير ناقص أو غلط في الـ token.
5. **`JWT_SECRET`:** من غيره بيشتغل بقيمة افتراضية ضعيفة. لازم تحطه في الـ production.

---

## 5) إزاي تعمل الديمو فيديو (20 درجة)

المطلوب في البونس 4 حاجات: **Website functionality / Backend / Database live / Multiple users**. السكريبت تحت بيغطيهم بالترتيب في حوالي **13-16 دقيقة**.

### التجهيز (قبل التسجيل)
1. افتح الموقع المنشور (اللينك العام) وسخّنه (افتح `/api/health`).
2. جهّز نافذتين: **(أ)** المتصفح على الموقع، **(ب)** VS Code مفتوح على مجلد المشروع، و**(ج)** نافذة قاعدة البيانات: لوحة Turso (قسم الـ SQL/Data) أو `turso db shell sfh`.
3. جهّز في نافذة الـ DB الاستعلامات دي جاهزة للنسخ:
   ```sql
   SELECT id, name, dosage, times FROM medications ORDER BY id DESC LIMIT 3;
   SELECT id, user_name, user_role, action, outcome FROM audit_logs ORDER BY id DESC LIMIT 5;
   SELECT id, rule_code, priority, status FROM clinical_flags ORDER BY id DESC LIMIT 5;
   SELECT to_phone, kind, body FROM sms_log ORDER BY id DESC LIMIT 5;
   ```
4. استخدم **نافذة متصفح خاصة (Incognito)** لكل مستخدم علشان تسجل دخول بأكتر من حساب في نفس الوقت بدون ما تخرج.
5. برنامج التسجيل: **OBS Studio** (مجاني) أو Xbox Game Bar (`Win + G`) أو Zoom (Share screen + Record). سجّل الشاشة كلها + الميكروفون. دقة 1080p.
6. اقفل الإشعارات (Do Not Disturb) وكبّر الـ zoom في المتصفح لـ 110-125% علشان الكلام يبان.

### السكريبت (الوقت تقريبي)

**0:00 - 1:00 | مقدمة**
- اسم المشروع، الفريق، والفكرة في جملتين: "منصة لمتابعة صحة العيلة، فيها 7 أنواع مستخدمين، backend بـ Node/Express وقاعدة بيانات SQLite على Turso، ومنشورة على Render."
- ورّي اللينك العام في الـ address bar.

**1:00 - 5:30 | Website functionality + Multiple users (كل مستخدم وصفحاته)**

| المستخدم | تعمل إيه (ورّي إنه بيتحفظ) |
|---|---|
| **Register** | سجّل حساب جديد (Patient) ← ده يثبت إن التسجيل شغال. اعمل Forgot password سريعاً. |
| **Sara (Patient)** | Dashboard ← Medications: ضيف دواء وعلّم جرعة Taken ← Symptoms: سجّل عرض شدته 9 ← Vitals: سجّل حرارة 39.2 ← Wounds: افتح الجرح وضيف صورة ← Documents: ارفع PDF وجرّب ملف .exe (يترفض) ← Recovery: سجّل الألم 9 تلات مرات ورا بعض (هيظهر "your surgical team was alerted") ← Sharing: شارك بالإيميل وبعدين Revoke وورّي Access history. |
| **Hassan (Elderly)** | Daily check-in ← Activity: ضيف قراءة سقوط (ورّي الـ alert) ← Devices: "Demo: abnormal reading" ← Emergency: اضغط SOS (ورّي جدول الـ delivery) وبعدين Resolve. |
| **Mona (Parent)** | بدّل بين Youssef و Hassan من القايمة اللي فوق ← Youssef: التطعيمات وحجز موعد (اختار دكتور وتاريخ وslot) ← Notifications: ورّي تنبيه الـ SOS والجهاز. |
| **Dr. Omar (Doctor)** | Clinical flags: افتح flag الحرارة، سجّل قرار بسبب ← Trends (رسوم بيانية فيها علامات الـ flags) ← Care plan: ضيف تعليمات وهدف ← Decision history. |
| **Dr. Layla (Surgeon)** | Surgical recovery: ورّي flag "PAIN_CRITICAL" اللي ظهر ← أضف تمرين تأهيل ← (اختياري) Complete recovery. |
| **Nour (Nurse)** | My patients ← Recovery & visits: New visit (ورّي إن الممرضة المعيّنة بس تقدر). |
| **Admin (Hala)** | Staff accounts: اعمل موظف جديد ← Patients & assignments: عيّنه لمريض ← SMS gateway log: ورّي الرسائل اللي اتبعتت. ركّز على إن الأدمن **ميشوفش بيانات طبية**. |

> نقطة قوية: ورّي إن Hassan لما يحاول يفتح ملف Sara (بتغيير الرقم في الـ URL مثلاً أو من API) بياخد "permission denied".

**5:30 - 10:00 | Backend (اشرح الكود في VS Code)**
امشي بالترتيب ده وقول جملة أو اتنين لكل ملف (الجدول في القسم 3.3):
1. `server/index.js` ← تركيب الـ routes والـ middleware والـ error handler.
2. `server/lib/auth.js` ← JWT والباسورد المشفّر.
3. `server/lib/access.js` ← دالة `accessFor` و `guard` (الصلاحيات + الـ audit). **دي أهم نقطة تشرحها.**
4. ملف route واحد بالتفصيل، مثلاً `routes/family.js` ← `POST /profiles/:id/medications`: guard ← validation ← `INSERT`.
5. `server/lib/rules.js` ← قاعدة الضغط ≥ 160 تعمل flag، وإزاي بنمنع التكرار.
6. `server/lib/scheduler.js` ← كل 30 ثانية: تذكير ثم تصعيد للـ caregiver. ورّي زرار "Check due reminders now" في الموقع وهو شغال.
7. `tests/smoke.test.js` ← شغّل `npm test` وورّي إن 109 اختبار نجحوا (اختياري بس بيدّي انطباع قوي).

**10:00 - 13:00 | Database live (الجزء المطلوب صراحةً)**
1. في نافذة الـ DB شغّل `SELECT ... FROM medications ORDER BY id DESC LIMIT 3;` ← ورّي النتيجة "قبل".
2. على الموقع (كـ Sara) ضيف دواء اسمه مثلاً `Live Demo Pill`.
3. ارجع لنافذة الـ DB وشغّل نفس الاستعلام ← **الصف الجديد ظهر**. قول: "ده الدواء اللي لسه مضيفه من الموقع."
4. كرر مع حاجة تانية: علّم الجرعة Taken وشغّل `SELECT status FROM dose_logs ORDER BY id DESC LIMIT 5;` ← الـ status اتغيّر.
5. ورّي `audit_logs` بعد ما Hassan حاول يفتح ملف Sara: صف بـ `outcome = denied`.
6. ورّي `clinical_flags` و `sms_log` بعد ما حصلت الأحداث.
7. اختم بـ `SELECT name FROM sqlite_master WHERE type='table';` وقول: "35 جدول بيغطّوا كل الـ subsystems."

**13:00 - 15:00 | Deployment والخاتمة**
- ورّي لوحة Render (Live + Environment variables بدون إظهار القيم السرية + Logs).
- ورّي GitHub repo.
- اذكر بصراحة اللي محاكاة (القسم 6) وإيه اللي كان هيتغير في الـ production الحقيقي.
- شكراً.

### نصايح للتسجيل
- اتكلم بالراحة وسمّي كل صفحة قبل ما تفتحها.
- لو حاجة فشلت (بسبب البطء مثلاً) كمّل وقول إنها cold start، أو أعد اللقطة.
- راجع الفيديو قبل التسليم: الصوت واضح؟ الكلام على الشاشة مقروء؟ ظهر أي سر (token/password) غلط؟ لو آه اقطعها.
- ارفعه على YouTube (Unlisted) أو Google Drive وحط اللينك وتأكد إنه يفتح من حساب تاني.

---

## 6) اللي محاكاة (قولها بصراحة في الفيديو)

| الحاجة | اللي في المشروع | في المشروع الحقيقي |
|---|---|---|
| إرسال SMS | بتتسجل في جدول `sms_log` وبتظهر في صفحة الأدمن | شركة SMS (مثلاً Twilio) |
| الأجهزة والـ Bluetooth | أزرار "Demo" بتولّد قراءات وأعطال | بوابة الأجهزة/الـ IoT |
| إيميل استرجاع الباسورد | الكود بيظهر على الشاشة (`EXPOSE_RESET_TOKEN`) | سيرفر إيميل |
| "الذكاء الاصطناعي" | قواعد واضحة قابلة للتفسير في `rules.js` | ممكن تتطور لموديل ML مع بقاء القواعد كحد أمان |
| ميزة الموقع في SOS | بتستخدم GPS المتصفح بعد إذن المستخدم | تطبيق موبايل |

---

## 7) أسئلة متوقعة من الدكتور
- **"إزاي بتحمي الخصوصية؟"** ← `access.js`: المريض هو اللي بيدي الصلاحية ويسحبها، والصلاحية ليها مستوى وفئات، وكل وصول متسجل، وموظف المستشفى محتاج تعيين + موافقة المريض.
- **"إيه الفرق بين الـ flag والتشخيص؟"** ← الـ flag بيقول السبب والمعيار والأولوية للطبيب فقط، والقرار دايماً للطبيب وبيتسجل مع تبريره.
- **"لو السيرفر وقع؟"** ← البيانات في Turso مش على السيرفر، فبترجع بمجرد إعادة التشغيل.
- **"إزاي بتضمن إن التذكير مش بيتكرر؟"** ← الأعمدة `reminder_sent` و `escalated` في `dose_logs`.
- **"إيه اللي حصل لو شخصين حجزوا نفس الميعاد؟"** ← السيرفر بيرفض الحجز الثاني بـ 409 Conflict.
