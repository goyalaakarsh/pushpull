#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod scanner;

use eframe::egui;
use rayon::prelude::*;
use scanner::{fetch_repo, scan_repos, RepoStatus};
use std::path::PathBuf;
use std::process::Command;
use std::sync::mpsc::{self, Receiver};
use std::thread;

fn main() -> eframe::Result {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("Git Radar — Workspace Repo Control Center")
            .with_inner_size([1000.0, 620.0])
            .with_min_inner_size([720.0, 420.0]),
        ..Default::default()
    };
    eframe::run_native(
        "Git Radar",
        options,
        Box::new(|_cc| Ok(Box::new(GitRadarApp::new()))),
    )
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Filter {
    All,
    Dirty,
    Ahead,
    Behind,
    Stashed,
    Stale30,
}

struct GitRadarApp {
    root: String,
    repos: Vec<RepoStatus>,
    search: String,
    filter: Filter,
    status: String,
    status_err: bool,
    scan_rx: Option<Receiver<Result<scanner::GitScanResult, String>>>,
    fetch_rx: Option<Receiver<String>>,
}

impl GitRadarApp {
    fn new() -> Self {
        let mut app = Self {
            root: r"E:\Projects".to_string(),
            repos: Vec::new(),
            search: String::new(),
            filter: Filter::All,
            status: "Ready".into(),
            status_err: false,
            scan_rx: None,
            fetch_rx: None,
        };
        app.start_scan();
        app
    }

    fn start_scan(&mut self) {
        if self.scan_rx.is_some() {
            return;
        }
        let root = self.root.clone();
        let (tx, rx) = mpsc::channel();
        self.scan_rx = Some(rx);
        self.status = format!("Scanning git repos in {root}...");
        self.status_err = false;
        thread::spawn(move || {
            let _ = tx.send(scan_repos(&root));
        });
    }

    fn start_fetch_all(&mut self, paths: Vec<PathBuf>) {
        if self.fetch_rx.is_some() || paths.is_empty() {
            return;
        }
        let count = paths.len();
        let (tx, rx) = mpsc::channel();
        self.fetch_rx = Some(rx);
        self.status = format!("Fetching {count} repo(s) in parallel...");
        self.status_err = false;
        thread::spawn(move || {
            let results: Vec<Result<String, String>> =
                paths.par_iter().map(|p| fetch_repo(p)).collect();
            let ok = results.iter().filter(|r| r.is_ok()).count();
            let fail = results.len() - ok;
            let _ = tx.send(format!("Fetch done: {ok} succeeded, {fail} failed."));
        });
    }

    fn matches(&self, r: &RepoStatus) -> bool {
        let ok_filter = match self.filter {
            Filter::All => true,
            Filter::Dirty => r.dirty_count > 0,
            Filter::Ahead => r.ahead > 0,
            Filter::Behind => r.behind > 0,
            Filter::Stashed => r.stash_count > 0,
            Filter::Stale30 => r.days_since_commit >= 30,
        };
        if !ok_filter {
            return false;
        }
        let q = self.search.trim().to_lowercase();
        if q.is_empty() {
            return true;
        }
        r.name.to_lowercase().contains(&q)
            || r.branch.to_lowercase().contains(&q)
            || r.last_commit_msg.to_lowercase().contains(&q)
    }
}

impl eframe::App for GitRadarApp {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();

        if let Some(rx) = &self.scan_rx {
            if let Ok(res) = rx.try_recv() {
                self.scan_rx = None;
                match res {
                    Ok(sr) => {
                        let dirty = sr.repos.iter().filter(|r| r.dirty_count > 0).count();
                        let ahead = sr.repos.iter().filter(|r| r.ahead > 0).count();
                        self.status = format!(
                            "Scanned {} repo(s) in {} ms ({dirty} dirty, {ahead} unpushed)",
                            sr.repos.len(),
                            sr.elapsed_ms
                        );
                        self.status_err = false;
                        self.repos = sr.repos;
                    }
                    Err(e) => {
                        self.status = e;
                        self.status_err = true;
                    }
                }
            } else {
                ctx.request_repaint_after(std::time::Duration::from_millis(120));
            }
        }

        if let Some(rx) = &self.fetch_rx {
            if let Ok(msg) = rx.try_recv() {
                self.fetch_rx = None;
                self.status = msg;
                self.status_err = false;
                self.start_scan();
            } else {
                ctx.request_repaint_after(std::time::Duration::from_millis(150));
            }
        }

        let busy = self.scan_rx.is_some() || self.fetch_rx.is_some();

        egui::Panel::top("top").show(ui, |ui| {
            ui.add_space(4.0);
            ui.horizontal(|ui| {
                ui.heading("Git Radar");
                ui.add_space(8.0);
                ui.add(egui::TextEdit::singleline(&mut self.root).desired_width(210.0));
                if ui.add_enabled(!busy, egui::Button::new("Scan")).clicked() {
                    self.start_scan();
                }
                if ui
                    .add_enabled(!busy && !self.repos.is_empty(), egui::Button::new("Fetch All"))
                    .clicked()
                {
                    let paths = self.repos.iter().map(|r| r.path.clone()).collect();
                    self.start_fetch_all(paths);
                }
                ui.add(
                    egui::TextEdit::singleline(&mut self.search)
                        .desired_width(200.0)
                        .hint_text("Search repo, branch, commit..."),
                );
            });
            ui.add_space(4.0);
            ui.horizontal(|ui| {
                for (f, label) in [
                    (Filter::All, "All"),
                    (Filter::Dirty, "Dirty"),
                    (Filter::Ahead, "Ahead / Unpushed"),
                    (Filter::Behind, "Behind"),
                    (Filter::Stashed, "Stashed"),
                    (Filter::Stale30, "Stale > 30d"),
                ] {
                    if ui.selectable_label(self.filter == f, label).clicked() {
                        self.filter = f;
                    }
                }
            });
            ui.add_space(4.0);
        });

        egui::Panel::bottom("bottom").show(ui, |ui| {
            ui.horizontal(|ui| {
                let color = if self.status_err {
                    egui::Color32::from_rgb(235, 90, 80)
                } else {
                    egui::Color32::from_rgb(120, 205, 145)
                };
                ui.colored_label(color, &self.status);
            });
        });

        egui::CentralPanel::default().show(ui, |ui| {
            let visible: Vec<&RepoStatus> = self.repos.iter().filter(|r| self.matches(r)).collect();
            if visible.is_empty() && !busy {
                ui.centered_and_justified(|ui| {
                    ui.label("No matching git repositories found.");
                });
                return;
            }

            let mut fetch_one: Option<PathBuf> = None;

            egui::ScrollArea::vertical().show(ui, |ui| {
                for r in visible {
                    egui::Frame::group(ui.style()).show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.add_sized(
                                [150.0, 20.0],
                                egui::Label::new(egui::RichText::new(&r.name).strong().size(14.0))
                                    .truncate(),
                            )
                            .on_hover_text(r.path.to_string_lossy().into_owned());

                            ui.add_sized(
                                [100.0, 20.0],
                                egui::Label::new(
                                    egui::RichText::new(&r.branch)
                                        .color(egui::Color32::from_rgb(130, 185, 250)),
                                )
                                .truncate(),
                            );

                            if r.dirty_count > 0 {
                                ui.colored_label(
                                    egui::Color32::from_rgb(245, 180, 75),
                                    format!("{} dirty", r.dirty_count),
                                );
                            } else {
                                ui.colored_label(
                                    egui::Color32::from_rgb(95, 200, 125),
                                    "clean",
                                );
                            }

                            if r.ahead > 0 {
                                ui.colored_label(
                                    egui::Color32::from_rgb(110, 200, 250),
                                    format!("↑{}", r.ahead),
                                );
                            }
                            if r.behind > 0 {
                                ui.colored_label(
                                    egui::Color32::from_rgb(240, 110, 95),
                                    format!("↓{}", r.behind),
                                );
                            }
                            if r.stash_count > 0 {
                                ui.label(egui::RichText::new(format!("{} stash", r.stash_count)).weak());
                            }
                            ui.label(egui::RichText::new(format!("{}d ago", r.days_since_commit)).weak());

                            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                                if ui.small_button("Folder").clicked() {
                                    let _ = Command::new("explorer").arg(&r.path).spawn();
                                }
                                if ui.small_button("Terminal").clicked() {
                                    let _ = Command::new("cmd")
                                        .args(["/C", "start", "powershell", "-NoExit", "-Command", &format!("Set-Location '{}'", r.path.display())])
                                        .spawn();
                                }
                                if ui.small_button("VS Code").clicked() {
                                    let _ = Command::new("cmd")
                                        .args(["/C", "code", &r.path.to_string_lossy()])
                                        .spawn();
                                }
                                if !r.remote_url.is_empty()
                                    && ui.add_enabled(!busy, egui::Button::new("Fetch").small()).clicked()
                                {
                                    fetch_one = Some(r.path.clone());
                                }
                            });
                        });
                        if !r.last_commit_msg.is_empty() {
                            ui.label(
                                egui::RichText::new(&r.last_commit_msg)
                                    .weak()
                                    .size(11.5),
                            );
                        }
                    });
                    ui.add_space(4.0);
                }
            });

            if let Some(p) = fetch_one {
                self.start_fetch_all(vec![p]);
            }
        });
    }
}
