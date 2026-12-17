<!DOCTYPE html>
<html>
<head>
  <!--
    If you are serving your web app in a path other than the root, change the
    href value below to reflect the base path you are serving from.

    The path provided below has to start and end with a slash "/" in order for
    it to work correctly.

    For more details:
    * https://developer.mozilla.org/en-US/docs/Web/HTML/Element/base

    This is a placeholder for base href that will be replaced by the value of
    the `--base-href` argument provided to `flutter build`.
  -->
  <base href="/">

  <meta charset="UTF-8">
  <meta content="IE=Edge" http-equiv="X-UA-Compatible">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="description" content="Your digital companion for D&D 5e. Create, manage, and play your characters with the best digital character sheet.">

  <!-- Open Graph / Facebook -->
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://character-craft-5-5e.web.app/">
  <meta property="og:title" content="Character Craft 5.5e">
  <meta property="og:description" content="Your digital companion for D&D 5e. Create, manage, and play your characters with the best digital character sheet.">
  <meta property="og:image" content="https://character-craft-5-5e.web.app/icons/Icon-192.png">

  <!-- Twitter -->
  <meta property="twitter:card" content="summary">
  <meta property="twitter:url" content="https://character-craft-5-5e.web.app/">
  <meta property="twitter:title" content="Character Craft 5.5e">
  <meta property="twitter:description" content="Your digital companion for D&D 5e. Create, manage, and play your characters with the best digital character sheet.">
  <meta property="twitter:image" content="https://character-craft-5-5e.web.app/icons/Icon-192.png">

  <!-- iOS meta tags & icons -->
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black">
  <meta name="apple-mobile-web-app-title" content="Character Craft 5.5e">
  <link rel="apple-touch-icon" href="icons/Icon-192.png">

  <!-- Favicon -->
  <link rel="icon" type="image/png" href="favicon.png"/>

  <title>Character Craft 5.5e</title>
  <link rel="manifest" href="manifest.json">
  <style>
    body {
      background-color: #121212; /* Fundo escuro para as laterais */
      margin: 0;
      height: 100vh;
      width: 100vw;
      overflow: hidden;
    }
  </style>
</head>
<body>
  <!-- Mobile Interstitial -->
  <div id="mobile-interstitial" style="display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: #121212; z-index: 9999; flex-direction: column; align-items: center; justify-content: center; color: white; text-align: center; padding: 20px; font-family: sans-serif;">
    <img src="icons/Icon-192.png" style="width: 120px; height: 120px; margin-bottom: 30px; border-radius: 24px; box-shadow: 0 4px 8px rgba(0,0,0,0.3);">
    <h1 id="interstitial-title" style="margin-bottom: 20px; font-size: 28px; font-weight: bold;">Character Craft 5.5e</h1>
    <p id="interstitial-msg" style="margin-bottom: 40px; max-width: 90%; line-height: 1.6; color: #e0e0e0; font-size: 18px;">
      This application is not available on mobile web browsers. Please download the native app for your device.
    </p>
    <a id="store-button" href="#" style="background-color: #4CAF50; color: white; padding: 18px 36px; text-decoration: none; border-radius: 50px; font-weight: bold; font-size: 18px; margin-bottom: 20px; display: inline-block; box-shadow: 0 4px 6px rgba(0,0,0,0.2); transition: transform 0.1s;">
      Download App
    </a>
  </div>

  <script>
    // Native "Leave site?" prompt when a screen reports unsaved work.
    // The check is installed by Dart (lib/utils/unload_guard_web.dart).
    window.addEventListener('beforeunload', function (e) {
      if (typeof window.__ccUnsavedCheck === 'function' && window.__ccUnsavedCheck()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  </script>

  <script>
    (function() {
      var isAndroid = /Android/i.test(navigator.userAgent);
      var isiOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
      var isMobile = isAndroid || isiOS;

      if (isMobile) {
        var interstitial = document.getElementById('mobile-interstitial');
        var storeBtn = document.getElementById('store-button');
        var msgEl = document.getElementById('interstitial-msg');

        // Localization
        var lang = navigator.language || navigator.userLanguage;
        var isPt = lang && lang.toLowerCase().startsWith('pt');

        if (isPt) {
          msgEl.innerText = "Este aplicativo não está disponível em navegadores móveis. Por favor, baixe o aplicativo nativo para o seu dispositivo.";
        }

        if (isAndroid) {
          storeBtn.href = "https://play.google.com/store/apps/details?id=com.charactercraft.renanmgs";
          storeBtn.innerText = isPt ? "Baixar no Google Play" : "Get it on Google Play";
          interstitial.style.display = 'flex';
        } else if (isiOS) {
          storeBtn.href = "https://apps.apple.com/app/id6746456690";
          storeBtn.innerText = isPt ? "Baixar na App Store" : "Download on the App Store";
          interstitial.style.display = 'flex';
        } else {
          // Fallback for other mobile devices
          storeBtn.style.display = 'none';
          interstitial.style.display = 'flex';
        }
      } else {
        // Only load Flutter if NOT mobile
        var script = document.createElement('script');
        script.src = "flutter_bootstrap.js";
        script.async = true;
        document.body.appendChild(script);
      }
    })();
  </script>
</body>
</html>
