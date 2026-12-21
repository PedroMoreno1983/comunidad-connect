import UIKit
import WebKit
import Capacitor

// The server validates both role and community on this dynamic route.
final class LabBridge: CAPBridgeViewController {
    private let admin = "https://conviveconnect.com/admin/laboratorio-lider"
    private let launch = UIButton(type: .system)
    private var watch: Timer?
    private var token: String?
    private var validUntil = Date.distantPast
    private var retry = Date.distantPast
    private var request: Task<Void, Never>?
    private weak var lab: LiderLab?
    private var store = WKWebsiteDataStore.nonPersistent()

    override func viewDidLoad() {
        super.viewDidLoad()
        launch.configuration = .filled()
        launch.setTitle("Probar Líder en iPhone", for: .normal)
        launch.isHidden = true
        launch.translatesAutoresizingMaskIntoConstraints = false
        launch.addTarget(self, action: #selector(openLab), for: .touchUpInside)
        view.addSubview(launch)
        NSLayoutConstraint.activate([
            launch.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            launch.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -32)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(resetLab),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
        watch = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.check() }
        }
    }

    @objc private func resetLab() {
        request?.cancel()
        request = nil
        launch.isHidden = true
        validUntil = .distantPast
        if token != nil { store = .nonPersistent() }
        token = nil
        lab?.finish()
        lab = nil
    }

    private var onPage: Bool {
        UIApplication.shared.applicationState == .active && webView?.url?.absoluteString == admin
    }

    private func check() {
        guard onPage, let cookies = webView?.configuration.websiteDataStore.httpCookieStore else {
            resetLab()
            return
        }
        if token != nil && validUntil <= Date() { resetLab() }
        cookies.getAllCookies { [weak self] values in
            guard let self = self, self.onPage else { return }
            let auth = values.filter {
                ["conviveconnect.com", ".conviveconnect.com"].contains($0.domain)
                && !$0.value.isEmpty && $0.name.range(of: #"^sb-[a-z0-9]+-auth-token(\.\d+)?$"#,
                    options: .regularExpression) != nil
            }.sorted { $0.name < $1.name }
            guard !auth.isEmpty else { self.resetLab(); return }
            let header = HTTPCookie.requestHeaderFields(with: auth)["Cookie"] ?? ""
            guard !header.isEmpty else { self.resetLab(); return }
            if let current = self.token, header != current { self.resetLab() }
            if self.request == nil && self.validUntil.timeIntervalSinceNow < 30 && Date() >= self.retry {
                self.validate(header)
            }
        }
    }

    private func validate(_ header: String) {
        var req = URLRequest(url: URL(string: admin)!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        req.setValue(header, forHTTPHeaderField: "Cookie")
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCache = nil
        let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        request = Task { [weak self] in
            defer { session.invalidateAndCancel() }
            let result = try? await session.data(for: req)
            guard let self = self, !Task.isCancelled, self.onPage else { return }
            self.request = nil
            guard let (data, response) = result, let http = response as? HTTPURLResponse,
                  http.statusCode == 200, http.url == req.url, http.mimeType == "text/html",
                  let html = String(data: data, encoding: .utf8), Self.authorized(html) else {
                self.resetLab()
                self.retry = Date().addingTimeInterval(20)
                return
            }
            self.token = header
            self.validUntil = Date().addingTimeInterval(300)
            self.launch.isHidden = false
            self.view.bringSubviewToFront(self.launch)
        }
    }

    static func authorized(_ html: String) -> Bool {
        guard !html.contains("NEXT_REDIRECT"), !html.contains("http-equiv=\"refresh\"") else { return false }
        if html.contains(">Laboratorio Líder</h1>") && html.contains(">Carros asistidos de tu comunidad</h2>") { return true }
        let payload = html.replacingOccurrences(of: "\\\"", with: "\"")
        return ["self.__next_f.push(", "\"children\":\"Laboratorio Líder\"",
            "\"children\":\"Carros asistidos de tu comunidad\"", "\"attempts\":", "\"prompts\":"]
            .allSatisfy { payload.contains($0) }
    }

    @objc private func openLab() {
        guard onPage, token != nil, validUntil > Date(), presentedViewController == nil else { return }
        let sheet = LiderLab()
        sheet.store = store
        sheet.clearSession = { [weak self] in self?.store = .nonPersistent() }
        sheet.modalPresentationStyle = .overFullScreen
        lab = sheet
        present(sheet, animated: true)
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class LiderLab: UIViewController, WKNavigationDelegate {
    var store: WKWebsiteDataStore!
    var clearSession: (() -> Void)?
    private let origin = "https://www.lider.cl"
    private var shop: WKWebView!
    private let status = UILabel()
    private var run: Task<Void, Never>?
    private var blocked = false
    private var script = ""
    private var size = 0
    private var skipped = [Int: String]()
    private let items: [(name: String, qty: Int, path: String)] = [
        ("Leche Colun 1 L", 2, "/ip/Leche-Entera-Natural-Caja-1-l-1-L/00780292077754"),
        ("Coca-Cola 1,5 L", 1, "/ip/Bebida-Coca-Cola-Original-Botella-Desechable-1-5-L/00780161000162"),
        ("Arroz grado 1 kg", 3, "/ip/Arroz-Grado-1-Grano-Largo-Bolsa-1-kg/00780142025014"),
        ("Avena 500 g", 2, "/ip/Avena-Instant-nea-500-g/00780012017027"),
        ("Azúcar rubia 1 kg", 1, "/ip/Az-car-Rubia-Granulada-Bolsa-1-Kg/00780150500124"),
        ("Harina 1 kg", 2, "/ip/Harina-todo-uso-1-kg/00780265100001"),
        ("Mermelada 225 g", 1, "/ip/Mermelada-Mora-225-g/00780298500127"),
        ("Mayonesa 230 g", 1, "/ip/Mayonesa-Deli-Doypack-230-g/00780015908174"),
        ("Atún 400 g", 1, "/ip/At-n-Medallones-400-g/00040000722696"),
        ("Galletas 116 g", 3, "/ip/GalletasTriton-Naranja-116-g/00844529171991")
    ]

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        shop = WKWebView(frame: .zero, configuration: config)
        shop.navigationDelegate = self
        status.numberOfLines = 0
        status.font = .preferredFont(forTextStyle: .footnote)
        status.text = "Líder · Prueba interna. Solo con carro vacío. No pagues."
        let panel = UIStackView()
        panel.axis = .vertical
        panel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(panel)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([panel.topAnchor.constraint(equalTo: safe.topAnchor),
            panel.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            panel.bottomAnchor.constraint(equalTo: safe.bottomAnchor)])
        panel.addArrangedSubview(status)
        for titles in [["Cerrar","Detener","Borrar sesión"],["1 producto","10 productos","Revisar carro"]] {
            let row = UIStackView()
            row.distribution = .fillEqually
            for title in titles {
                let button = UIButton(type: .system)
                button.titleLabel?.adjustsFontSizeToFitWidth = true
                button.setTitle(title, for: .normal)
                button.addAction(UIAction { [weak self] _ in self?.action(title) }, for: .touchUpInside)
                row.addArrangedSubview(button)
            }
            row.heightAnchor.constraint(equalToConstant: 44).isActive = true
            panel.addArrangedSubview(row)
        }
        panel.addArrangedSubview(shop)
        guard let url = Bundle.main.url(forResource: "lider-trial", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else {
            status.text = "No se encontró el módulo de prueba."
            return
        }
        script = source.trimmingCharacters(in: .whitespacesAndNewlines)
        shop.load(URLRequest(url: URL(string: origin + "/lists")!))
    }

    func finish() {
        run?.cancel()
        shop?.stopLoading()
        presentingViewController?.dismiss(animated: false)
    }

    private func action(_ title: String) {
        switch title {
        case "Cerrar": finish()
        case "Borrar sesión": clearSession?(); finish()
        case "Detener":
            run?.cancel()
            shop.stopLoading()
            status.text = "Prueba detenida. Revisa el carro antes de volver a iniciar."
        default:
            guard run == nil, !blocked, !script.isEmpty else { return }
            if title == "Revisar carro" {
                if size == 0 { shop.load(URLRequest(url: URL(string: origin + "/cart")!)) }
                else { start(0) }
                return
            }
            let n = title == "1 producto" ? 1 : 10
            let lines = items.prefix(n).map { "\($0.qty) × \($0.name)" }.joined(separator: "\n")
            let alert = UIAlertController(title: "Solo con carro vacío y cuenta de prueba", message: lines, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancelar", style: .cancel))
            alert.addAction(UIAlertAction(title: "Carro vacío, iniciar", style: .default) { [weak self] _ in self?.start(n) })
            present(alert, animated: true)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard navigationAction.targetFrame?.isMainFrame != false else { decisionHandler(.allow); return }
        guard let url = navigationAction.request.url, url.scheme == "https", url.host == "www.lider.cl",
              url.port == nil, url.user == nil, url.password == nil,
              !["checkout","payment","pago","place-order","finalizar"].contains(where: { url.path.lowercased().contains($0) }) else {
            decisionHandler(.cancel)
            run?.cancel()
            status.text = "Destino fuera del laboratorio. Prueba detenida."
            return
        }
        if url.path.hasPrefix("/blocked") { challenge() }
        decisionHandler(.allow)
    }

    private func challenge() {
        blocked = true
        run?.cancel()
        status.text = "Líder pidió verificación humana. Prueba detenida sin reintentos."
    }

    private enum Failure: Error { case uncertain }

    private func pause(_ ms: UInt64) async throws {
        try await Task.sleep(nanoseconds: ms * 1_000_000)
    }

    private func navigate(_ path: String) async throws {
        try Task.checkCancellation()
        let target = URL(string: origin + path)!
        shop.load(URLRequest(url: target))
        for _ in 0..<60 {
            try await pause(500)
            if shop.url?.path == path && !shop.isLoading {
                try await pause(5200)
                return
            }
        }
        throw Failure.uncertain
    }

    private func inspect(_ index: Int, _ op: String, _ count: Int = 0) async throws -> String {
        let sku = items[index].path.split(separator: "/").last!
        for attempt in 0...7 {
            try Task.checkCancellation()
            let js = "\(script)('\(sku)','\(op)',\(count))"
            let result = try await shop.evaluateJavaScript(js) as? String ?? "unknown"
            try Task.checkCancellation()
            if result == "challenge" { challenge(); throw CancellationError() }
            let waiting = (op == "read" && (result == "unknown" || result == String(count)))
                || (op == "cart" && result == "unknown" && index == 0)
                || (op == "add" && count == 0 && result == "pending")
            if !waiting || attempt >= (op == "read" ? 7 : 4) { return result }
            try await pause(800)
        }
        throw Failure.uncertain
    }

    private func start(_ length: Int) {
        guard run == nil, !blocked else { return }
        run = Task { [weak self] in
            guard let self = self else { return }
            defer { self.run = nil }
            do {
                if length > 0 {
                    self.size = length
                    self.skipped.removeAll()
                    for i in 0..<length {
                        let item = self.items[i]
                        self.status.text = "\(i+1)/\(length) · \(item.name) × \(item.qty)"
                        try await self.navigate(item.path)
                        for count in 0..<item.qty {
                            let result = try await self.inspect(i, "add", count)
                            if count == 0 && ["unavailable", "pending"].contains(result) {
                                self.skipped[i] = result == "unavailable" ? "agotado" : "sin botón"
                                break
                            }
                            guard result == "clicked" else { throw Failure.uncertain }
                            try await self.pause(1500)
                            guard try await self.inspect(i, "read", count) == String(count+1) else { throw Failure.uncertain }
                        }
                    }
                }
                self.status.text = "Comprobando cantidades en Líder…"
                try await self.navigate("/cart")
                var differences = [String]()
                var units = 0
                for i in 0..<self.size {
                    let item = self.items[i]
                    let result = try await self.inspect(i, "cart")
                    if result == String(item.qty) { units += item.qty }
                    else {
                        let seen = Int(result).map { String($0) } ?? self.skipped[i] ?? "sin confirmar"
                        differences.append("\(item.name) · \(seen) · pedido: \(item.qty)")
                    }
                }
                self.status.text = "\(self.size-differences.count)/\(self.size) comprobados · \(units) unidades confirmadas. No pagues.\n" + differences.joined(separator: "\n")
            } catch {
                if !Task.isCancelled { self.status.text = "No se confirmó la operación. Revisa el carro antes de continuar." }
            }
        }
    }
}
