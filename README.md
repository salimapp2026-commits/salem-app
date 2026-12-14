# Salem (سَليم)

Salem is an elderly-care app for families, with a wearable band and a companion
called **Rafiq**. Many older parents in Egypt live alone while their children
work in another city or abroad. Salem lets the family know their parent is
okay, reminds the parent about their medicines, and raises the alarm when
something is wrong.

## Three roles

- **Elder**: a simple home screen with large buttons. SOS, today's medicines,
  Rafiq, and messages to the family.
- **Caregiver** (son, daughter, relative): sees whether the elder is okay, gets
  alerts, sees medicines and readings, and sees the elder's location with every
  SOS. Live location while the elder's app is open is free for everyone during
  the beta and becomes part of Salem Pro later.
- **Doctor**: sees the health data the family shares and writes prescriptions.
  Doctors never see location.

The role is chosen once and can't be changed. Every permission is enforced in
the database with row-level security, not only in the app.

## Features

- **SOS**: a confirmed press alerts the care circle at once, then adds the
  phone's location. The elder's phone then opens the dialer with the ambulance
  number 123 typed in, so one more tap calls for help (Salem never places the
  call itself). It opens even without internet.
- **Fall detection** (Salem Band prototype, off by default): fall alerts from the
  Salem Band, with an "Are you okay?" step. See Status below.
- **Medicine reminders**: a push to the elder's phone at each dose time with
  **Taken / Not yet / Later**. Not yet and Later remind again, with at most 3
  reminders per dose.
  If a dose is still unconfirmed after the last reminder, the main caregiver
  gets one plain message, never an alarm. The elder and the main caregiver add
  and stop medicines in the app.
- **Family linking**: a 4-digit code that works once, for 15 minutes. Type it on the
  other person's phone, or scan it as a QR code with the camera. The scanner reads the
  code on the phone; no picture is kept or sent.
- **Rafiq, daily check-in**: Rafiq says good morning and good evening, asks how the
  elder feels, and reads its messages aloud. If the elder answers "Not good", the
  family gets one message that day; the elder can turn this off. Crisis words show
  help numbers and alert the family.
- **Rafiq chat** (invited test accounts only for now, and off until the person turns it on): the elder writes to Rafiq in
  Arabic or English, asks about their own medicines and readings, and can send a
  photo. Rafiq gives food ideas and food plans that take the health history into
  account, and gives a careful first reading of a lab result or an X-ray that never
  says "all clear" and always ends with the doctor. It adds a medicine or sends a
  message to the family only after the elder presses Yes. A caregiver can ask Rafiq
  about the elder if the elder allows it: medicines, readings, the mood answer, the last
  7 days, and whether the elder told Rafiq they ate (Rafiq asks the elder once before
  sharing that). There is no voice input.
  The chat uses an outside AI model: see [Rafiq and AI](#rafiq-and-ai).
- **Rafiq ML, anomaly detection**: Rafiq learns each elder's own normal (a personal
  baseline of median and MAD over past days) and flags what is unusual for
  *that person*. It uses an **Isolation Forest written from scratch** (100
  trees, 20 features) plus simple rules, in Python with numpy for training. The
  model is exported as JSON and scored by a TypeScript port on the server. Tests
  require the two versions to give exactly the same results.
- **Health history**: conditions, allergies, weight and height, filled in by the elder
  or the main caregiver.
- **Doctor directory**: doctors who choose to be listed, with their specialty, degree,
  clinic address and monthly price. Each doctor sets their own price. The
  primary caregiver subscribes first (never the elder), then the doctor joins the
  care circle.
- **Salem Band over Bluetooth** (prototype): the app reads heart rate, steps, skin
  temperature and the band's SOS button.
- **Plans**: Free, Family and Family Plus, shown in Egyptian pounds in Egypt and in US
  dollars elsewhere. Payments (plans and doctors) are not connected yet, so nothing is
  charged: the payment page says so and continues as a test.
- **Health Connect**: reads heart rate, blood oxygen, steps and sleep from
  Android Health Connect.
- **Accessibility**: text size from 100 % to 150 % and high contrast on every screen.
- **Phones and tablets**: the screens fill a tablet as well as a phone.
- **Arabic and right-to-left**: Arabic text and right-to-left layout are built.
  This beta runs in English while the Arabic UI is finished.

## Privacy

- Doctors never see location.
- Caregivers and doctors never see the elder's chats with Rafiq. Chats are saved in the
  elder's account. The family learns the elder's mood, meals and plans only if the elder
  allows it, never their words. Safety is the exception: danger words, a painful fall,
  chest pain or an injury photo alert the family.
- Rafiq never diagnoses. It says something is unusual compared with the
  person's normal and suggests contacting the doctor. Salem is not a medical
  device.
- Positions shared while the app is open are deleted after 30 days, except the
  most recent one.

## Rafiq and AI

Rafiq is two separate things:

- **Rafiq ML** is our own code and our own trained model. It runs on Salem's server and
  uses no outside AI.
- **Rafiq chat** uses open models (DeepSeek, with GLM as the fallback) hosted by an
  outside provider, **Fireworks AI in the USA**. When the chat is on, what the person
  writes, the photos they send, and the medicines, readings and health history needed
  to answer are sent there. Names in Salem's data are removed first, but anything
  printed on a photo is sent as it is. Salem's own safety rules check every message and
  reply: Rafiq never diagnoses and never gives a dose.

The app's full privacy policy is in
[`native/src/lib/privacyPolicy.ts`](native/src/lib/privacyPolicy.ts).

## Tech stack

| Part | Built with |
|---|---|
| App | React Native 0.81 (bare, no Expo) + TypeScript; React Navigation, TanStack Query, Zustand |
| Native modules | Kotlin: location, battery, text-to-speech, build flags |
| Backend | Supabase: PostgreSQL with row-level security, Edge Functions (Deno + TypeScript), pg_cron, pg_net |
| Push | OneSignal + Firebase Cloud Messaging |
| Rafiq ML | Python 3 + numpy (training); TypeScript (scoring in production) |
| Rafiq chat | DeepSeek and GLM through the Fireworks AI API, with our own safety layer (TypeScript) |
| Camera | react-native-camera-kit + ML Kit (pairing QR codes) |
| Health data | Android Health Connect |
| Salem Band | ESP32 (Arduino C++): MAX30102 (heart rate, SpO₂), MAX30205 (skin temperature), MPU6050 (motion, falls), NEO-6M GPS, BLE |
| Band case | OpenSCAD (STL files included) |
| Tests | Vitest + PGlite: the database migrations are tested against a real Postgres engine |

## Repository layout

```
native/               the Android app (React Native + Kotlin)
supabase/migrations/  the database: tables, row-level security, functions, cron jobs
supabase/functions/   Edge Functions: notifications, band data, Rafiq ML, Rafiq chat, check-ins, trends
ml/                   Rafiq training code (Python + numpy) and reports
band/firmware/        Salem Band firmware (ESP32) and one test sketch per sensor
band/case/            band case in OpenSCAD, with STL files
tests/                app and database tests (Vitest)
docs/                 design notes: band protocol, Rafiq ML plan and results, data retention
```

## Status

Preparing a beta with families in Egypt. **Android only.**

The band firmware runs on real hardware: heart rate, skin temperature, motion
and fall detection, GPS and the SOS button all work, and the band sends its data
and SOS alerts to a phone over Bluetooth. The app can now connect to it.

The code here and the APK below are the same version, **0.9.20** (December 2026), with
the new screen design. Rafiq chat is open to invited test accounts only for now.

## Download the APK

**[Download Salem for Android (APK)](https://github.com/salimapp2026-commits/salem-app/releases/latest/download/Salem.apk)**

This link always gets the newest published version (now **0.9.20-beta**). Every version,
with its SHA-256 checksum and install steps, is on the
[Releases](https://github.com/salimapp2026-commits/salem-app/releases) page.

To install, open the file on the phone and allow **Install unknown apps** when
Android asks. If you have 0.9.2 or later, the new version installs over it and
keeps you signed in. Versions before 0.9.2 must be uninstalled first.

## Team

Adam Gabr, Jowairya Shehab, Seif Hossam
WE School for Applied Technology, Cairo

All rights reserved.
