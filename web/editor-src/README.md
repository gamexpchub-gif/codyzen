# CodyZen Code — editor bundle

Code মোডের editor হলো [CodeMirror 6](https://codemirror.net) (MIT লাইসেন্স)। সব দরকারি অংশ একটা ফাইলে জোড়া দিয়ে `../vendor/codemirror.js` বানানো হয়। website শুধু সেই তৈরি ফাইলটা ব্যবহার করে, তাই সার্ভারে Node লাগে না।

editor বদলাতে চাইলে প্রথমে প্যাকেজগুলো install করুন:

```bash
npm install
```

তারপর নতুন `../vendor/codemirror.js` বানান:

```bash
npm run build
```

`index.js`-এ আছে কোন ফাইলে কোন ভাষা হবে, আর তিনটা থিম (Neo Dark, Dark, Light)।
