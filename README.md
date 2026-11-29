# CodyZen AI

নিজের সার্ভারে চলা coding আর chat AI। এতে website আর Android অ্যাপ (APK) দুটোই আছে, আর কোনো বাইরের AI API ব্যবহার হয় না।

## প্রজেক্টের গঠন

| ফোল্ডার | কী আছে |
|---|---|
| `server/` | CodyZen API (FastAPI)। প্রশ্ন নিয়ে নিজের মডেলের কাছে পাঠায়, উত্তর একটু একটু করে (streaming) ফেরত দেয়, আর website দেখায় |
| `web/` | Website: চ্যাট, কোড ব্লকে কপি বাটন, পুরনো চ্যাট সেভ থাকে, মোবাইলেও চলে |
| `app/` | Android অ্যাপ (Flutter) |
| `deploy/` | HTTPS-এর জন্য Caddy সেটিং |
| `training/` | শূন্য থেকে লেখা Mini GPT, নিজের মডেল ট্রেন করা শেখার জন্য |
| `docker-compose.yml` | VPS-এ এক কমান্ডে সব চালু করার ফাইল |

## কীভাবে কাজ করে

```
Website / Android অ্যাপ  →  Caddy (HTTPS)  →  CodyZen server  →  Ollama (মডেল)
```

এখন মডেল হিসেবে চলছে **Qwen2.5-Coder**। এটা open-source (Apache-2.0 লাইসেন্স), আর পুরোপুরি আপনার নিজের সার্ভারে চলে। পরে নিজের fine-tune করা CodyZen মডেল তৈরি হলে শুধু `CODYZEN_MODEL` বদলে দিলেই হবে।

---

## ১. VPS-এ চালু করা

### কেমন VPS লাগবে

| মডেল | RAM | উত্তরের মান |
|---|---|---|
| `qwen2.5-coder:1.5b` | কমপক্ষে ৪ GB | শুরুর জন্য ঠিক আছে, CPU-তে চলে |
| `qwen2.5-coder:7b` | ১৬ GB, অথবা GPU | অনেক ভালো |

যেকোনো Ubuntu VPS চলবে, যেমন Hetzner, DigitalOcean, Contabo বা Vultr।

### ধাপগুলো

১. VPS-এ Docker install করুন:

```bash
curl -fsSL https://get.docker.com | sh
```

২. কোড নামান:

```bash
git clone https://github.com/gamexpchub-gif/codyzen.git
```

```bash
cd codyzen
```

৩. সেটিং ফাইল বানান, তারপর `.env` খুলে নিজের ডোমেইন বসান:

```bash
cp .env.example .env
```

```bash
nano .env
```

৪. চালু করুন:

```bash
docker compose up -d --build
```

প্রথমবার মডেল ডাউনলোড হতে কয়েক মিনিট লাগবে। অগ্রগতি দেখতে:

```bash
docker compose logs -f model-pull
```

৫. ব্রাউজারে আপনার ডোমেইন (অথবা `http://VPS-এর-IP`) খুলুন। বাঁদিকের নিচে সবুজ বিন্দু দেখালে CodyZen প্রস্তুত।

**ডোমেইন থাকলে:** DNS-এ একটা `A` record দিয়ে ডোমেইনটা VPS-এর IP-তে পয়েন্ট করুন। Caddy নিজেই ফ্রি HTTPS সার্টিফিকেট নিয়ে নেবে।

---

## ২. Android অ্যাপ (APK)

### সহজ উপায়: GitHub নিজেই APK বানাবে

১. GitHub-এ repo খুলে **Settings → Secrets and variables → Actions → Variables** এ যান। একটা variable যোগ করুন: নাম `CODYZEN_SERVER`, মান `https://আপনার-ডোমেইন`।

২. **Actions** ট্যাবে গিয়ে **Build APK** বেছে নিন, তারপর **Run workflow** চাপুন।

৩. কাজ শেষ হলে সেই run খুলুন। **Artifacts** অংশে **codyzen-apk** ডাউনলোড করুন, unzip করুন, তারপর ফোনে install করুন।

অ্যাপের ভেতরের মেনুতে **সার্ভারের ঠিকানা** অপশন আছে, সেখান থেকে পরেও ঠিকানা বদলানো যায়।

### নিজের PC-তে বানাতে চাইলে

Flutter আর Android Studio install থাকতে হবে।

```bash
cd app
```

```bash
flutter build apk --release --dart-define=CODYZEN_SERVER=https://আপনার-ডোমেইন
```

APK তৈরি হবে এখানে: `app/build/app/outputs/flutter-apk/app-release.apk`

**Play Store-এ দেওয়ার আগে:** এখন APK debug key দিয়ে sign করা হয়, যা নিজে install করার জন্য ঠিক আছে। Play Store-এর জন্য নিজের release key বানাতে হবে।

---

## ৩. নিজের PC-তে টেস্ট করা (ঐচ্ছিক)

১. [Ollama](https://ollama.com) install করে মডেল নামান:

```bash
ollama pull qwen2.5-coder:1.5b
```

২. সার্ভারের প্যাকেজ install করুন:

```bash
pip install -r server/requirements.txt
```

৩. সার্ভার চালু করুন:

```bash
uvicorn server.main:app --port 8000
```

ব্রাউজারে `http://localhost:8000` খুলুন। Android emulator থেকে অ্যাপ এই সার্ভারে নিজে থেকেই (`10.0.2.2:8000`) যুক্ত হবে।

---

## ৪. নিজের মডেল ট্রেন করা শেখা

`training/` ফোল্ডারে শূন্য থেকে লেখা Mini GPT আছে, ব্যাখ্যা বাংলায়। বিস্তারিত দেখুন `training/README.md`-এ।

## রোডম্যাপ

- [x] শূন্য থেকে Mini GPT (`training/`)
- [x] CodyZen সার্ভার, website আর Android অ্যাপ
- [ ] BPE tokenizer
- [ ] কোড আর বহুভাষার ডেটা জোগাড়
- [ ] LoRA দিয়ে fine-tune করে নিজের CodyZen মডেল
- [ ] CodyZen Think: reasoning আর RL
- [ ] CodyZen Memory: RAG আর vector database
- [ ] CodyZen Fix: কোড চালিয়ে error ঠিক করার agent
- [ ] ব্যবহারকারী লগইন
