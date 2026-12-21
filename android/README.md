# لوسي على أندرويد

تطبيق أندرويد أصلي بواجهة الويب نفسها. التطبيق يعمل عبر السحابة فقط: كل المحادثات
واستخراج النص من الصور (OCR) تتم على خدمة .NET البعيدة
(`https://locy-api-ammar.fly.dev` افتراضيًا)، ولا يوجد أي موديل ذكاء اصطناعي أو
محرّك `llama.cpp` أو Tesseract مدمج داخل التطبيق.

## البناء

```powershell
npm run android:apk      # APK للتجربة (debug، موقّع بمفتاح debug)
npm run android:release  # APK بوضع release، موقّع بمفتاح الإصدار
```

السكربت يبني الواجهة أولًا (`vite build`)، ينسخ `dist` فقط إلى
`android/app/src/main/assets/www` بعد حذف الأصول القديمة، ثم يشغّل Gradle. يحتاج:

- JDK 17
- Android SDK (platform 36، build-tools 36.0.0)

لا حاجة إلى NDK أو CMake أو نسخة محلية من `llama.cpp`.

الإصدار مأخوذ من `package.json`: `versionName` هو رقم الإصدار نفسه، و
`versionCode` يُحسب من الأجزاء الثلاثة (major*10000 + minor*100 + patch،
فمثلًا 1.1.15 تصبح 10115). يمكن تجاوزهما بـ `-PversionName`/`-PversionCode`
أو بمتغيّري البيئة `LOCY_VERSION_NAME`/`LOCY_VERSION_CODE`.

بناء `release` يحتاج `android/keystore.properties` (storeFile، storePassword،
keyAlias، keyPassword). إن كان الملف غائبًا يفشل البناء برسالة واضحة بدلًا من
إنتاج APK غير موقّع، أما `assembleDebug` فيعمل دائمًا.

المخرجات:

- `android/app/build/outputs/apk/debug/app-debug.apk`
- `android/app/build/outputs/apk/release/app-release.apk`

## كيف يعمل

- `MainActivity` يشغّل `WebView` على خادم محلي صغير (`LocalServer`، المنفذ 8731)
  حتى تعمل وحدات ES و`localStorage` و`fetch` كما في نسخة الحاسوب. الخادم المحلي
  هو السبب الوحيد للسماح بـ cleartext، وهو محدود في
  `network_security_config.xml` على `127.0.0.1` و`localhost` فقط.
- `android-bridge.ts` ينفّذ واجهة `LocyBridge` فوق قناة `LocyNative`، ويحفظ
  الإعدادات والمحادثات في `localStorage`.
- المحادثات وOCR وملفات PDF تُرسل إلى الـ API البعيد عبر HTTPS، وردود
  المساعد تصل متدفقة وتُعرض في الواجهة.

## الأذونات

التطبيق يطلب الإنترنت وحالة الشبكة فقط للاتصال بالخدمة البعيدة، إضافة إلى
الإشعارات والاهتزاز وخدمة المزامنة في الخلفية وتذكيرات إعادة التشغيل.
اختيار الملفات يتم عبر منتقي النظام (SAF)، لذلك لا حاجة إلى
`MANAGE_EXTERNAL_STORAGE` أو `READ_EXTERNAL_STORAGE`.

## القيود الحالية

- لا يوجد جهاز/محاكي في بيئة التطوير، لذلك لم يُختبر التطبيق على جهاز حقيقي بعد.
- التطبيق يحتاج اتصالًا بالإنترنت للعمل؛ لا يوجد استدلال محلي.
- الذكاء الاصطناعي المحلي للجوال مؤرشف خارج التطبيق في `local ai for mobile/`.
