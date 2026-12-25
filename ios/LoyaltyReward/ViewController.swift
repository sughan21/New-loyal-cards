import UIKit
import WebKit
import AVFoundation

class ViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {

    private var webView: WKWebView!
    private var progressView: UIProgressView!
    private var progressObservation: NSKeyValueObservation?
    private var pendingUrlToLoad: URL?

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .darkContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white

        setupWebView()
        setupProgressBar()
        loadApplication()
    }

    private func setupWebView() {
        let userContentController = WKUserContentController()
        userContentController.add(self, name: "iosAction")

        // Prepare device & persistent session info safely (base64-encoded for arbitrary UTF-8/emojis)
        let rawDeviceName = UIDevice.current.name
        let deviceId = UIDevice.current.identifierForVendor?.uuidString ?? UUID().uuidString
        let model = UIDevice.current.model
        let iosVersion = "iOS " + UIDevice.current.systemVersion
        let appVersionName = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.3"
        let appVersionCodeStr = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "40"
        let appVersionCode = Int(appVersionCodeStr) ?? 40

        let savedPhone = UserDefaults.standard.string(forKey: IosCravingNotifier.prefSavedPhone) ?? ""
        let savedProfile = UserDefaults.standard.string(forKey: IosCravingNotifier.prefSavedProfile) ?? ""
        let cravingsEnabled = IosCravingNotifier.isCravingsEnabled()

        let deviceNameB64 = rawDeviceName.data(using: .utf8)?.base64EncodedString() ?? ""
        let modelB64 = model.data(using: .utf8)?.base64EncodedString() ?? ""
        let savedPhoneB64 = savedPhone.data(using: .utf8)?.base64EncodedString() ?? ""
        let savedProfileB64 = savedProfile.data(using: .utf8)?.base64EncodedString() ?? ""

        // Bridge injection providing full parity with AndroidBridge + IosBridge
        let bridgeScriptSource = """
        (function() {
            function b64Decode(b64) {
                if (!b64) return "";
                try {
                    var bin = atob(b64);
                    var bytes = new Uint8Array(bin.length);
                    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    return new TextDecoder().decode(bytes);
                } catch (e) { return ""; }
            }
            var _phone = b64Decode("\(savedPhoneB64)");
            var _profile = b64Decode("\(savedProfileB64)");
            var _cravingsEnabled = \(cravingsEnabled ? "true" : "false");
            var _deviceName = b64Decode("\(deviceNameB64)");
            var _model = b64Decode("\(modelB64)");

            function postMsg(type, payload) {
                try {
                    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.iosAction) {
                        window.webkit.messageHandlers.iosAction.postMessage(Object.assign({ type: type }, payload || {}));
                    }
                } catch (e) {}
            }

            var bridge = {
                getUserDeviceName: function() { return _deviceName; },
                getDeviceId: function() { return "\(deviceId)"; },
                getDeviceName: function() { return _model; },
                getIosVersion: function() { return "\(iosVersion)"; },
                getAppVersionName: function() { return "\(appVersionName)"; },
                getAppVersionCode: function() { return \(appVersionCode); },
                savePersistentSession: function(phone, userJson) {
                    _phone = String(phone || "");
                    _profile = String(userJson || "");
                    postMsg("saveSession", { phone: _phone, profile: _profile });
                },
                getPersistentSessionPhone: function() { return _phone; },
                getPersistentSessionProfile: function() { return _profile; },
                clearPersistentSession: function() {
                    _phone = "";
                    _profile = "";
                    postMsg("clearSession");
                },
                isDailyCravingsEnabled: function() { return _cravingsEnabled; },
                setDailyCravingsEnabled: function(enabled) {
                    _cravingsEnabled = !!enabled;
                    postMsg("setCravingsEnabled", { enabled: _cravingsEnabled });
                },
                triggerCravingPreviewNotification: function() {
                    postMsg("previewCraving");
                },
                postNativeNotification: function(title, message) {
                    postMsg("postNotification", { title: String(title || ""), message: String(message || "") });
                },
                openExternalUrl: function(url) {
                    postMsg("openExternalUrl", { url: String(url || "") });
                }
            };
            window.IosBridge = bridge;
            if (!window.AndroidBridge) {
                window.AndroidBridge = bridge;
            }
        })();
        """

        let userScript = WKUserScript(
            source: bridgeScriptSource,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false
        )
        userContentController.addUserScript(userScript)

        let configuration = WKWebViewConfiguration()
        configuration.userContentController = userContentController
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.bounces = true
        webView.backgroundColor = .white
        webView.isOpaque = false

        view.addSubview(webView)

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    // MARK: - WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let type = body["type"] as? String else { return }

        switch type {
        case "saveSession":
            let phone = body["phone"] as? String ?? ""
            let profile = body["profile"] as? String ?? ""
            UserDefaults.standard.set(phone, forKey: IosCravingNotifier.prefSavedPhone)
            UserDefaults.standard.set(profile, forKey: IosCravingNotifier.prefSavedProfile)
            IosCravingNotifier.refreshAndScheduleAll()

        case "clearSession":
            UserDefaults.standard.removeObject(forKey: IosCravingNotifier.prefSavedPhone)
            UserDefaults.standard.removeObject(forKey: IosCravingNotifier.prefSavedProfile)
            IosCravingNotifier.refreshAndScheduleAll()

        case "setCravingsEnabled":
            let enabled = body["enabled"] as? Bool ?? true
            IosCravingNotifier.setCravingsEnabled(enabled)

        case "previewCraving":
            IosCravingNotifier.sendPreviewNotification()

        case "postNotification":
            let title = body["title"] as? String ?? "Loyalty Reward"
            let msg = body["message"] as? String ?? ""
            if !msg.isEmpty {
                IosCravingNotifier.postImmediateNotification(title: title, message: msg)
            }

        case "openExternalUrl":
            if let urlStr = body["url"] as? String, let url = URL(string: urlStr) {
                DispatchQueue.main.async {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                }
            }

        default:
            break
        }
    }

    private func setupProgressBar() {
        progressView = UIProgressView(progressViewStyle: .bar)
        progressView.translatesAutoresizingMaskIntoConstraints = false
        progressView.progressTintColor = UIColor(red: 184/255.0, green: 119/255.0, blue: 55/255.0, alpha: 1.0) // Gold
        progressView.trackTintColor = .clear
        view.addSubview(progressView)

        NSLayoutConstraint.activate([
            progressView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            progressView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progressView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            progressView.heightAnchor.constraint(equalToConstant: 3)
        ])

        progressObservation = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] (_, change) in
            guard let self = self, let progress = change.newValue else { return }
            self.progressView.progress = Float(progress)
            if progress >= 1.0 {
                UIView.animate(withDuration: 0.3, delay: 0.2, options: .curveEaseOut, animations: {
                    self.progressView.alpha = 0
                }) { _ in
                    self.progressView.progress = 0
                }
            } else {
                self.progressView.alpha = 1.0
            }
        }
    }

    private func loadApplication(customParam: String? = nil) {
        // Look for bundled web files in www folder
        if let wwwFolder = Bundle.main.url(forResource: "www", withExtension: nil) {
            var indexUrl = wwwFolder.appendingPathComponent("index.html")
            if let customParam = customParam, !customParam.isEmpty {
                if var components = URLComponents(url: indexUrl, resolvingAgainstBaseURL: false) {
                    components.query = customParam
                    if let newUrl = components.url {
                        indexUrl = newUrl
                    }
                }
            }
            webView.loadFileURL(indexUrl, allowingReadAccessTo: wwwFolder)
            return
        }

        // Fallback: Check root bundle for index.html
        if let directIndex = Bundle.main.url(forResource: "index", withExtension: "html") {
            let directory = directIndex.deletingLastPathComponent()
            webView.loadFileURL(directIndex, allowingReadAccessTo: directory)
            return
        }

        // If local files not bundled, load live GitHub Pages URL
        if let fallbackUrl = URL(string: "https://sughan21.github.io/New-loyal-cards/index.html") {
            webView.load(URLRequest(url: fallbackUrl))
        }
    }

    func handleCustomUrl(_ url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        let queryString = components.query ?? ""
        loadApplication(customParam: queryString)
    }

    // MARK: - WKUIDelegate Camera Permissions & External target="_blank" Links
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
            let scheme = (url.scheme ?? "").lowercased()
            if scheme == "http" || scheme == "https" || scheme == "tel" || scheme == "mailto" || scheme == "whatsapp" {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
        }
        return nil
    }

    @available(iOS 15.0, *)
    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(.grant)
    }

    // MARK: - alert(), confirm() and prompt()
    // WKWebView shows nothing for these unless the app does, so confirm() would always answer "no".
    private func showDialog(_ dialog: UIAlertController, else fallback: () -> Void) {
        guard view.window != nil, presentedViewController == nil else { return fallback() }
        present(dialog, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let dialog = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        showDialog(dialog, else: completionHandler)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let dialog = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        dialog.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        showDialog(dialog, else: { completionHandler(false) })
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let dialog = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        dialog.addTextField { $0.text = defaultText }
        dialog.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        dialog.addAction(UIAlertAction(title: "OK", style: .default) { [weak dialog] _ in
            completionHandler(dialog?.textFields?.first?.text ?? "")
        })
        showDialog(dialog, else: { completionHandler(nil) })
    }

    // MARK: - WKNavigationDelegate
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if let url = navigationAction.request.url {
            let scheme = (url.scheme ?? "").lowercased()
            if scheme == "tel" || scheme == "mailto" || scheme == "whatsapp" {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
                decisionHandler(.cancel)
                return
            }
            // Open external web links (Google Reviews, Maps, WhatsApp, etc.) in Safari/Maps outside WebView
            if (scheme == "http" || scheme == "https"), navigationAction.navigationType == .linkActivated {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Injected completion hook
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        print("WebView navigation failed: \(error.localizedDescription)")
    }

    deinit {
        progressObservation?.invalidate()
    }
}
