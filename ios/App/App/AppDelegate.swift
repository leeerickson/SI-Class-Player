import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    // A .dance file opened from Mail, Messages or Files: copy it into the app's caches and tell the page where it is
    // (window.ClassPlayerOpen(url, name)); the page adds it like a file picked in Songs. The page may still be
    // starting, so this tries again every half second for 30 s.
    private var pendingFiles: [(String, String)] = []
    private var deliverTries = 0
    private func takeFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let fm = FileManager.default
        guard let caches = fm.urls(for: .cachesDirectory, in: .userDomainMask).first else { return }
        let dir = caches.appendingPathComponent("incoming", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent("\(Int(Date().timeIntervalSince1970 * 1000))-\(url.lastPathComponent)")
        do { try fm.copyItem(at: url, to: dest) } catch { return }
        pendingFiles.append((dest.path, url.lastPathComponent))
        deliverFiles()
    }
    private func deliverFiles() {
        guard let first = pendingFiles.first else { deliverTries = 0; return }
        guard let vc = window?.rootViewController as? CAPBridgeViewController, let web = vc.bridge?.webView else { retryDeliver(); return }
        let quote: (String) -> String = { s in
            let data = try? JSONSerialization.data(withJSONObject: [s], options: [])
            let arr = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
            return String(arr.dropFirst().dropLast())
        }
        let js = "(function(){return typeof window.ClassPlayerOpen==='function'?(window.ClassPlayerOpen(\(quote("/_capacitor_file_" + first.0)),\(quote(first.1))),'yes'):'no'})()"
        web.evaluateJavaScript(js) { result, _ in
            if let r = result as? String, r == "yes" { self.pendingFiles.removeFirst(); self.deliverTries = 0; self.deliverFiles() } else { self.retryDeliver() }
        }
    }
    private func retryDeliver() {
        deliverTries += 1
        if deliverTries < 60 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.deliverFiles() } }
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        if url.isFileURL { takeFile(url); return true }
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
