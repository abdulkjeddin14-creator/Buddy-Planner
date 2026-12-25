import SwiftUI

@main
struct BuddyPlannerApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

@MainActor
final class PlannerModel: ObservableObject {
    @Published var username = ""
    @Published var password = ""
    @Published var invitation = ""
    @Published var serverAddress = ""
    @Published var user: PlannerUser?
    @Published var events: [PlannerEvent] = []
    @Published var question = ""
    @Published var newTitle = ""
    @Published var newDate = Date()
    @Published var conversation: [LearningExchange] = []
    @Published var status = ""
    @Published var busy = false
    private var client: PlannerClient?

    func signIn(register: Bool = false) async {
        busy = true
        defer { busy = false }
        do {
            guard let url = URL(string: serverAddress) else { throw PlannerClientError.invalidServerURL }
            let api = try PlannerClient(serverURL: url)
            let signedIn = try await (register
                ? api.register(username: username, password: password, invitation: invitation)
                : api.signIn(username: username, password: password))
            client = api
            user = signedIn
            password = ""
            invitation = ""
            status = ""
            await refresh()
        } catch { status = message(error) }
    }

    func addEvent() async {
        let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let client, !title.isEmpty else { return }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        busy = true
        defer { busy = false }
        do {
            try await client.addEvent(title: title, date: formatter.string(from: newDate))
            newTitle = ""
            await refresh()
        } catch { status = message(error) }
    }

    func refresh() async {
        guard let client else { return }
        do {
            events = try await client.events().sorted { $0.date < $1.date }
            status = ""
        } catch { status = message(error) }
    }

    func update(_ event: PlannerEvent, title: String, date: String) async -> Bool {
        guard let client else { return false }
        busy = true
        defer { busy = false }
        do {
            try await client.updateEvent(event, title: title, date: date)
            await refresh()
            return true
        } catch { status = message(error); return false }
    }

    func delete(_ event: PlannerEvent) async -> Bool {
        guard let client else { return false }
        busy = true
        defer { busy = false }
        do {
            try await client.deleteEvent(event)
            await refresh()
            return true
        } catch { status = message(error); return false }
    }

    func ask() async {
        let text = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let client, !text.isEmpty else { return }
        busy = true
        defer { busy = false }
        do {
            let answer = try await client.study(question: text, history: conversation)
            conversation.append(LearningExchange(question: text, answer: answer))
            if question == text { question = "" }
            status = ""
        } catch { status = message(error) }
    }

    func signOut() async {
        guard let client else { return }
        do {
            try await client.signOut()
            self.client = nil
            user = nil
            events = []
            conversation = []
            question = ""
            status = ""
        } catch { status = message(error) }
    }

    private func message(_ error: Error) -> String {
        switch error {
        case PlannerClientError.invalidServerURL: return "Enter the HTTPS address of your Buddy Planner site."
        case PlannerClientError.server(_, let message): return message
        default: return "Could not connect. Check the site address and your connection."
        }
    }
}

struct ContentView: View {
    @StateObject private var model = PlannerModel()
    @State private var selectedEvent: PlannerEvent?

    var body: some View {
        NavigationStack {
            if model.user == nil {
                Form {
                    Section("Connect to your planner") {
                        TextField("HTTPS site address", text: $model.serverAddress)
                            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        TextField("Username", text: $model.username)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("Password", text: $model.password)
                        SecureField("Invitation code for new accounts", text: $model.invitation)
                        Button("Sign in") { Task { await model.signIn() } }
                            .disabled(model.busy || model.username.isEmpty || model.password.isEmpty)
                        Button("Create account") { Task { await model.signIn(register: true) } }
                            .disabled(model.busy || model.username.isEmpty || model.password.isEmpty)
                    }
                    Text("This is an experimental app. The online planner must be set up separately.")
                        .font(.footnote)
                    if !model.status.isEmpty { Text(model.status).foregroundStyle(.red) }
                }.navigationTitle("Buddy Planner")
            } else {
                TabView {
                    NavigationStack {
                        List {
                            if !model.status.isEmpty { Text(model.status).foregroundStyle(.red) }
                            Section("Add an all-day event") {
                                TextField("Event title", text: $model.newTitle)
                                DatePicker("Date", selection: $model.newDate, displayedComponents: .date)
                                Button("Add event") { Task { await model.addEvent() } }
                                    .disabled(model.busy || model.newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            }
                            if model.events.isEmpty { Text("No events to show.") }
                            ForEach(model.events, id: \.id) { event in
                                Button {
                                    selectedEvent = event
                                } label: {
                                    VStack(alignment: .leading) {
                                        Text(event.title).font(.headline)
                                        Text([event.date, event.time].compactMap { $0 }.joined(separator: " "))
                                            .font(.subheadline)
                                    }
                                }
                            }
                            Button("Refresh") { Task { await model.refresh() } }
                            Button("Sign out") { Task { await model.signOut() } }
                        }.navigationTitle("Calendar")
                            .sheet(item: $selectedEvent) { event in
                                EventEditor(event: event, model: model)
                            }
                    }.tabItem { Label("Calendar", systemImage: "calendar") }
                    NavigationStack {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Questions and up to four previous exchanges are sent to GitHub Copilot. Avoid personal information.")
                                .font(.footnote)
                            ScrollView {
                                ForEach(Array(model.conversation.enumerated()), id: \.offset) { _, exchange in
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text("You").bold()
                                        Text(exchange.question)
                                        Text("Buddy").bold()
                                        Text(exchange.answer)
                                    }.frame(maxWidth: .infinity, alignment: .leading).padding(.bottom)
                                }

                                struct EventEditor: View {
                                    let event: PlannerEvent
                                    @ObservedObject var model: PlannerModel
                                    @Environment(\.dismiss) private var dismiss
                                    @State private var title: String
                                    @State private var date: String
                                    @State private var confirmDelete = false

                                    init(event: PlannerEvent, model: PlannerModel) {
                                        self.event = event
                                        self.model = model
                                        _title = State(initialValue: event.title)
                                        _date = State(initialValue: event.date)
                                    }

                                    var body: some View {
                                        NavigationStack {
                                            Form {
                                                TextField("Title", text: $title)
                                                TextField("Date (YYYY-MM-DD)", text: $date)
                                                Text("Time, repeat and reminder settings are preserved. Editing a repeating event changes every occurrence.")
                                                    .font(.footnote)
                                                if !model.status.isEmpty { Text(model.status).foregroundStyle(.red) }
                                                Button("Save") {
                                                    Task { if await model.update(event, title: title, date: date) { dismiss() } }
                                                }.disabled(model.busy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                                                Button("Delete event", role: .destructive) { confirmDelete = true }
                                                    .disabled(model.busy)
                                            }.navigationTitle("Edit event")
                                                .toolbar { Button("Cancel") { dismiss() } }
                                                .confirmationDialog("Delete this event and every repeat?", isPresented: $confirmDelete) {
                                                    Button("Delete", role: .destructive) {
                                                        Task { if await model.delete(event) { dismiss() } }
                                                    }
                                                }
                                        }
                                    }
                                }
                            }
                            TextField("Ask a question", text: $model.question, axis: .vertical)
                                .textFieldStyle(.roundedBorder)
                            Button("Ask Buddy") { Task { await model.ask() } }
                                .disabled(model.busy || model.question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            if !model.status.isEmpty { Text(model.status).foregroundStyle(.red) }
                        }.padding().navigationTitle("Learn")
                    }.tabItem { Label("Learn", systemImage: "book") }
                }
            }
        }
    }
}
