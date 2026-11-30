import UIKit
import UserNotifications

@main
class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {

    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            if granted {
                DispatchQueue.main.async {
                    IosCravingNotifier.refreshAndScheduleAll()
                }
            }
        }
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        IosCravingNotifier.refreshAndScheduleAll()
    }

    // Show notification banner & sound even while app is open in foreground
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }

    // MARK: UISceneSession Lifecycle
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        return UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
    }

    func application(
        _ application: UIApplication,
        didDiscardSceneSessions sceneSessions: Set<UISceneSession>
    ) {
    }
}

/// Manages daily rotating emotional dessert-craving local notifications (Morning, Afternoon, Evening, Night)
/// plus cloud special alerts pushed by the Store Owner via Supabase.
enum IosCravingNotifier {
    static let prefCravingsEnabled = "loyalty_owner_daily_cravings_approved"
    static let prefCachedCravings = "loyalty_cached_cravings_json"
    static let prefLastFetchMs = "loyalty_last_cravings_fetch_ms"
    static let prefLastOwnerCravingTs = "loyalty_last_owner_craving_ts"
    static let prefSavedPhone = "saved_customer_phone"
    static let prefSavedProfile = "saved_customer_profile"

    private static let supabaseUrl = "https://rhqpiskqgfmotazjzbnm.supabase.co"
    private static let supabaseKey = "sb_publishable_Jf7gwY9zb3exmw8RD98ERQ_o66Pq2xY"

    static func isCravingsEnabled() -> Bool {
        return UserDefaults.standard.bool(forKey: prefCravingsEnabled)
    }

    static func setCravingsEnabled(_ enabled: Bool) {
        UserDefaults.standard.set(enabled, forKey: prefCravingsEnabled)
        if enabled {
            scheduleWeeklyRotatingCravings()
        } else {
            cancelScheduledCravings()
        }
    }

    static func cancelScheduledCravings() {
        let center = UNUserNotificationCenter.current()
        var ids: [String] = []
        for slot in ["morning", "afternoon", "evening", "night"] {
            for weekday in 1...7 {
                ids.append("craving_\(slot)_d\(weekday)")
            }
        }
        center.removePendingNotificationRequests(withIdentifiers: ids)
    }

    static func refreshAndScheduleAll() {
        if isCravingsEnabled() {
            scheduleWeeklyRotatingCravings()
        } else {
            cancelScheduledCravings()
        }

        // Sync Owner's daily automated craving approval & check owner specials from Supabase
        DispatchQueue.global(qos: .utility).async {
            syncOwnerDailyApproval { approved in
                if approved {
                    fetchCloudCravingsIfNeeded()
                }
            }
            checkOwnerSpecialAlert()
        }
    }

    private static func syncOwnerDailyApproval(completion: @escaping (Bool) -> Void) {
        guard let url = URL(string: "\(supabaseUrl)/rest/v1/customers?phone=eq.__APP_CONFIG_CRAVING_SETTINGS__&select=name,history") else {
            completion(isCravingsEnabled())
            return
        }
        var req = URLRequest(url: url, timeoutInterval: 8.0)
        req.httpMethod = "GET"
        req.setValue(supabaseKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(supabaseKey)", forHTTPHeaderField: "Authorization")

        URLSession.shared.dataTask(with: req) { data, resp, _ in
            guard let data = data,
                  let http = resp as? HTTPURLResponse, http.statusCode == 200,
                  let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
                completion(isCravingsEnabled())
                return
            }
            var approved = false
            if let row = arr.first {
                let history = row["history"] as? [[String: Any]]
                let firstItem = history?.first
                if let flag = firstItem?["dailyAutomatedEnabled"] as? Bool {
                    approved = flag
                } else {
                    approved = (row["name"] as? String) == "APPROVED"
                }
            }
            DispatchQueue.main.async {
                setCravingsEnabled(approved)
                completion(approved)
            }
        }.resume()
    }

    static func sendPreviewNotification() {
        let hour = Calendar.current.component(.hour, from: Date())
        let slot: String
        if hour < 12 {
            slot = "morning"
        } else if hour < 17 {
            slot = "afternoon"
        } else if hour < 20 {
            slot = "evening"
        } else {
            slot = "night"
        }

        let (titles, messages) = loadPool(for: slot)
        guard !messages.isEmpty else { return }

        let (name, progress) = readPersonalization()
        let tIdx = pickNoRepeatIndex(key: "loyalty_used_titles_\(slot)", count: titles.count)
        let mIdx = pickNoRepeatIndex(key: "loyalty_used_msgs_\(slot)", count: messages.count)

        let content = UNMutableNotificationContent()
        content.title = apply(titles[tIdx], name: name, progress: progress)
        content.body = apply(messages[mIdx], name: name, progress: progress)
        content.sound = .default

        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 1.0, repeats: false)
        let req = UNNotificationRequest(identifier: "craving_preview_\(Int(Date().timeIntervalSince1970))", content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
    }

    private static func pickNoRepeatIndex(key: String, count: Int) -> Int {
        guard count > 1 else { return 0 }
        var used = (UserDefaults.standard.array(forKey: key) as? [Int] ?? []).filter { $0 >= 0 && $0 < count }
        var remaining = (0..<count).filter { !used.contains($0) }
        if remaining.isEmpty {
            let last = used.last ?? -1
            used.removeAll()
            remaining = (0..<count).filter { $0 != last }
            if remaining.isEmpty { remaining = Array(0..<count) }
        }
        let chosen = remaining.randomElement() ?? 0
        used.append(chosen)
        UserDefaults.standard.set(used, forKey: key)
        return chosen
    }

    static func postImmediateNotification(title: String, message: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = message
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 0.5, repeats: false)
        let req = UNNotificationRequest(identifier: "instant_\(UUID().uuidString)", content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
    }

    /// Schedules 28 unique rotating weekly calendar notifications (Morning 10:00, Afternoon 15:00,
    /// Evening 18:00, Night 20:45 across Sunday-Saturday) so every notification changes all week.
    static func scheduleWeeklyRotatingCravings() {
        let center = UNUserNotificationCenter.current()
        cancelScheduledCravings()

        let (name, progress) = readPersonalization()
        let slots: [(name: String, hour: Int, minute: Int, offset: Int)] = [
            ("morning", 10, 0, 0),
            ("afternoon", 15, 0, 2),
            ("evening", 18, 0, 4),
            ("night", 20, 45, 6)
        ]

        let daySeed = Calendar.current.component(.weekOfYear, from: Date())

        for slot in slots {
            let (titles, messages) = loadPool(for: slot.name)
            guard !titles.isEmpty, !messages.isEmpty else { continue }

            for weekday in 1...7 {
                let titleIdx = (weekday + daySeed + slot.offset) % titles.count
                let msgIdx = (weekday - 1 + daySeed * 3 + slot.offset) % messages.count

                let content = UNMutableNotificationContent()
                content.title = apply(titles[titleIdx], name: name, progress: progress)
                content.body = apply(messages[msgIdx], name: name, progress: progress)
                content.sound = .default

                var comps = DateComponents()
                comps.weekday = weekday
                comps.hour = slot.hour
                comps.minute = slot.minute

                let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: true)
                let req = UNNotificationRequest(identifier: "craving_\(slot.name)_d\(weekday)", content: content, trigger: trigger)
                center.add(req, withCompletionHandler: nil)
            }
        }
    }

    private static func fetchCloudCravingsIfNeeded() {
        let lastFetch = UserDefaults.standard.double(forKey: prefLastFetchMs)
        let nowMs = Date().timeIntervalSince1970 * 1000.0
        if nowMs - lastFetch < 12 * 3600 * 1000.0, UserDefaults.standard.string(forKey: prefCachedCravings) != nil {
            return
        }
        guard let url = URL(string: "https://sughan21.github.io/New-loyal-cards/data/cravings.json?_t=\(Int(nowMs))") else { return }
        var req = URLRequest(url: url, timeoutInterval: 8.0)
        req.httpMethod = "GET"
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            guard let data = data,
                  let http = resp as? HTTPURLResponse, http.statusCode == 200,
                  let text = String(data: data, encoding: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  obj["slots"] != nil else { return }
            UserDefaults.standard.set(text, forKey: prefCachedCravings)
            UserDefaults.standard.set(nowMs, forKey: prefLastFetchMs)
            DispatchQueue.main.async {
                scheduleWeeklyRotatingCravings()
            }
        }.resume()
    }

    private static func checkOwnerSpecialAlert() {
        guard let url = URL(string: "\(supabaseUrl)/rest/v1/customers?phone=eq.__APP_CONFIG_CRAVING__&select=name,history,last_updated") else { return }
        var req = URLRequest(url: url, timeoutInterval: 8.0)
        req.httpMethod = "GET"
        req.setValue(supabaseKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(supabaseKey)", forHTTPHeaderField: "Authorization")

        URLSession.shared.dataTask(with: req) { data, resp, _ in
            guard let data = data,
                  let http = resp as? HTTPURLResponse, http.statusCode == 200,
                  let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
                  let row = arr.first else { return }

            let updatedTs = (row["last_updated"] as? NSNumber)?.doubleValue ?? 0
            let lastSeenTs = UserDefaults.standard.double(forKey: prefLastOwnerCravingTs)
            let nowMs = Date().timeIntervalSince1970 * 1000.0
            let eighteenHoursMs = 18.0 * 3600.0 * 1000.0

            guard updatedTs > 0, (nowMs - updatedTs) <= eighteenHoursMs, updatedTs > lastSeenTs else { return }

            let history = row["history"] as? [[String: Any]]
            let firstItem = history?.first
            let rawTitle = (firstItem?["title"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "💛 A Sweet Note from Sugar Cubes Hopes"
            let rawMsg = (firstItem?["message"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? (row["name"] as? String ?? "")
            guard !rawMsg.isEmpty else { return }

            let (name, progress) = readPersonalization()
            postImmediateNotification(
                title: apply(rawTitle, name: name, progress: progress),
                message: apply(rawMsg, name: name, progress: progress)
            )
            UserDefaults.standard.set(updatedTs, forKey: prefLastOwnerCravingTs)
        }.resume()
    }

    private static func readPersonalization() -> (name: String, progress: String) {
        var name = "friend"
        var stamps = 0
        if let raw = UserDefaults.standard.string(forKey: prefSavedProfile),
           let data = raw.data(using: .utf8),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let fullName = obj["name"] as? String {
                let trimmed = fullName.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty && trimmed.lowercased() != "valued customer" {
                    name = trimmed.components(separatedBy: " ").first ?? trimmed
                }
            }
            if let s = obj["stamps"] as? Int {
                stamps = s
            } else if let sNum = obj["stamps"] as? NSNumber {
                stamps = sNum.intValue
            }
        }

        let progress: String
        if stamps >= 11 {
            progress = "🎁 Your FREE GIFT Voucher is unlocked & waiting for you!"
        } else if stamps == 10 {
            progress = "🎁 Just 1 MORE TICK to unlock your FREE GIFT!"
        } else if stamps == 7 {
            progress = "⚡ You are JUST 1 TICK away from 50% OFF!"
        } else if stamps == 4 {
            progress = "🔥 You are JUST 1 TICK away from 20% OFF!"
        } else if stamps == 8 {
            progress = "⚡ Your 50% OFF milestone is ready to enjoy!"
        } else if stamps == 5 {
            progress = "🏷️ Your 20% OFF reward is unlocked!"
        } else if stamps > 0 {
            progress = "Collect Tick #\(stamps + 1) of 11 on your visit!"
        } else {
            progress = "Start collecting your 11-tick VIP rewards today!"
        }
        return (name, progress)
    }

    private static func apply(_ template: String, name: String, progress: String) -> String {
        return template
            .replacingOccurrences(of: "{name}", with: name)
            .replacingOccurrences(of: "{progress}", with: progress)
            .replacingOccurrences(of: "  ", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func loadPool(for slot: String) -> (titles: [String], messages: [String]) {
        // 1. Try cloud cached JSON
        if let cached = UserDefaults.standard.string(forKey: prefCachedCravings),
           let data = cached.data(using: .utf8),
           let parsed = extractSlot(from: data, slot: slot) {
            return parsed
        }
        // 2. Try bundled www/data/cravings.json
        if let bundleUrl = Bundle.main.url(forResource: "cravings", withExtension: "json", subdirectory: "www/data"),
           let data = try? Data(contentsOf: bundleUrl),
           let parsed = extractSlot(from: data, slot: slot) {
            return parsed
        }
        // 3. Built-in fallback
        return builtInPool(for: slot)
    }

    private static func extractSlot(from data: Data, slot: String) -> ([String], [String])? {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let slots = root["slots"] as? [String: Any],
              let slotObj = slots[slot] as? [String: Any],
              let titles = slotObj["titles"] as? [String],
              let messages = slotObj["messages"] as? [String],
              !titles.isEmpty, !messages.isEmpty else {
            return nil
        }
        return (titles, messages)
    }

    private static func builtInPool(for slot: String) -> ([String], [String]) {
        switch slot {
        case "morning":
            return (
                [
                    "☀️ Good Morning, {name}!",
                    "💛 A Sweet Start for You, {name}",
                    "🌸 You Deserve a Bright Day",
                    "🧁 Morning Smile from Sugar Cubes Hopes",
                    "✨ Make Today Your Sweetest Day"
                ],
                [
                    "Good morning! No matter how busy today gets, don't forget to smile. Make today the best day by adding something sweet with Sugar Cubes Hopes! {progress}",
                    "Sending warm morning energy, {name}! Work hard, shine bright, and gift yourself a sweet reward at Sugar Cubes Hopes today. {progress}",
                    "Life feels lighter when there's something sweet to look forward to. Drop by Sugar Cubes Hopes today and brighten your day! {progress}",
                    "Wishing you a peaceful morning, {name}! Whenever your heart asks for a little comfort today, come share a sweet bite with us. {progress}",
                    "Don't let stress steal your smile today. Remember, pure happiness is just one sweet bite away at Sugar Cubes Hopes! {progress}",
                    "Start today believing something wonderful will happen — let it be a delicious dessert moment at Sugar Cubes Hopes! {progress}",
                    "You work so hard every single day, {name}. Promise yourself one small sweet treat just for your happiness today! {progress}"
                ]
            )
        case "afternoon":
            return (
                [
                    "🍰 Need a Little Afternoon Hug, {name}?",
                    "🍨 Pause & Treat Yourself",
                    "💛 Midday Sweet Escape",
                    "✨ Recharge Your Heart Today",
                    "😋 Afternoon Craving Calling?"
                ],
                [
                    "Half the day is done — take a deep breath, {name}! You deserve a gentle pause and something sweet at Sugar Cubes Hopes right now. {progress}",
                    "Feeling drained after lunch? Let a fresh, comforting dessert at Sugar Cubes Hopes bring your smile and energy right back! {progress}",
                    "Afternoons feel lighter when shared with sweetness. Bring a friend or enjoy a peaceful treat by yourself at Sugar Cubes Hopes! {progress}",
                    "Sometimes all a tiring afternoon needs is one spoonful of pure joy. Fresh desserts are waiting for you at Sugar Cubes Hopes! {progress}",
                    "You've been giving your best today, {name}. Reward your hard work with an afternoon treat made with love at Sugar Cubes Hopes! {progress}",
                    "One small dessert break can turn an ordinary afternoon into the happiest part of your day. Come visit Sugar Cubes Hopes! {progress}",
                    "One sweet bite can change your whole mood, {name}. Come recharge your heart at Sugar Cubes Hopes this afternoon! {progress}"
                ]
            )
        case "evening":
            return (
                [
                    "🌆 You Made It Through the Day!",
                    "☕ Evening Comfort Awaits, {name}",
                    "💖 Celebrate Today With Sweetness",
                    "🧁 Golden Hour Sweet Treat",
                    "✨ Unwind at Sugar Cubes Hopes"
                ],
                [
                    "You made it through another busy day, {name}! Come unwind and let Sugar Cubes Hopes turn your evening into pure comfort. {progress}",
                    "The best conversations happen over desserts. Call someone you love and meet at Sugar Cubes Hopes this evening! {progress}",
                    "Long day at work or classes? Leave all the tiredness behind and treat your soul to something warm and sweet with us. {progress}",
                    "Whether today was amazing or tough, a sweet bite at Sugar Cubes Hopes makes every evening feel warmer and kinder. {progress}",
                    "You gave your best today, {name} — now let us take care of you with something delicious at Sugar Cubes Hopes! {progress}",
                    "Evening cravings are your heart's way of saying 'you deserve joy.' Listen to it and drop by Sugar Cubes Hopes! {progress}",
                    "Make tonight feel special, {name}! Bring your family or friends to Sugar Cubes Hopes for a cheerful evening treat. {progress}"
                ]
            )
        default:
            return (
                [
                    "🌙 Sweet Dreams Start Here, {name}",
                    "🍫 One Last Sweet Smile Tonight",
                    "🌟 End Tonight Happily",
                    "🍨 Late-Night Comfort Craving",
                    "💛 Before You Sleep Tonight..."
                ],
                [
                    "Every good day deserves a sweet goodbye. Before the night ends, treat yourself to one last smile at Sugar Cubes Hopes! {progress}",
                    "Dinner always feels a little incomplete without something sweet, doesn't it? Sneak in a dessert at Sugar Cubes Hopes before closing! {progress}",
                    "Sleep happier tonight with a warm heart and a sweet memory from Sugar Cubes Hopes. We're still waiting for you! {progress}",
                    "Still thinking about something sweet tonight, {name}? Take this as your sign — grab your favorite dessert before bedtime! {progress}",
                    "A dessert at night isn't just food — it's peaceful comfort after everything you did today. Drop by Sugar Cubes Hopes tonight! {progress}",
                    "End today feeling grateful and happy, {name}. A sweet treat at Sugar Cubes Hopes is waiting for your VIP pass! {progress}",
                    "You deserve to finish today feeling cared for and cheerful. Stop by Sugar Cubes Hopes for one sweet final treat tonight! {progress}"
                ]
            )
        }
    }
}
