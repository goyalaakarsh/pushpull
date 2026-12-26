#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod scanner;

use eframe::egui;
use rayon::prelude::*;
use scanner::{
    fetch_repo, load_repo_details, pull_ff_only, quick_commit, run_git_action, scan_repos,
    RepoDetails, RepoStatus,
};
use std::path::PathBuf;
use std::process::Command;
use std::sync::mpsc::{self, Receiver};
use std::thread;

fn main() -> eframe::Result {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("Git Radar — Workspace Repo Control Center")
            .with_inner_size([1160.0, 680.0])
            .with_min_inner_size([840.0, 480.0]),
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

#[derive(Clone, Copy, PartialEq, Eq)]
enum SortBy {
    ActionFirst,
    Recent,
    NameAsc,
}

struct GitRadarApp {
    root: String,
    repos: Vec<RepoStatus>,
    search: String,
    filter: Filter,
    sort_by: SortBy,
    selected_path: Option<PathBuf>,
    details: Option<RepoDetails>,
    commit_msg: String,
    status: String,
    status_err: bool,
    scan_rx: Option<Receiver<Result<scanner::GitScanResult, String>>>,
    bulk_rx: Option<Receiver<String>>,
}

impl GitRadarApp {
    fn new() -> Self {
        let mut app = Self {
            root: r"E:\Projects".to_string(),
            repos: Vec::new(),
            search: String::new(),
            filter: Filter::All,
            sort_by: SortBy::ActionFirst,
            selected_path: None,
            details: None,
            commit_msg: String::new(),
            status: "Ready".into(),
            status_err: false,
            scan_rx: None,
            bulk_rx: None,
        };
        app.start_scan();
        app
    }

    fn apply_sort(&mut self) {
        match self.sort_by {
            SortBy::ActionFirst => self.repos.sort_by(|a, b| {
                (b.dirty_count > 0 || b.ahead > 0 || b.behind > 0)
                    .cmp(&(a.dirty_count > 0 || a.ahead > 0 || a.behind > 0))
                    .then_with(|| a.days_since_commit.cmp(&b.days_since_commit))
            }),
            SortBy::Recent => self
                .repos
                .sort_by(|a, b| a.days_since_commit.cmp(&b.days_since_commit)),
            SortBy::NameAsc => self
                .repos
                .sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase())),
        }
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

    fn refresh_selected_details(&mut self) {
        if let Some(p) = &self.selected_path {
            self.details = Some(load_repo_details(p));
        }
    }

    fn start_bulk_fetch(&mut self, paths: Vec<PathBuf>) {
        if self.bulk_rx.is_some() || paths.is_empty() {
            return;
        }
        let count = paths.len();
        let (tx, rx) = mpsc::channel();
        self.bulk_rx = Some(rx);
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

    fn start_bulk_pull_clean(&mut self) {
        let paths: Vec<PathBuf> = self
            .repos
            .iter()
            .filter(|r| r.dirty_count == 0 && r.behind > 0 && !r.remote_url.is_empty())
            .map(|r| r.path.clone())
            .collect();
        if paths.is_empty() {
            self.status = "No clean repos are behind remote.".into();
            self.status_err = false;
            return;
        }
        let count = paths.len();
        let (tx, rx) = mpsc::channel();
        self.bulk_rx = Some(rx);
        self.status = format!("Pulling (ff-only) {count} clean repo(s)...");
        self.status_err = false;
        thread::spawn(move || {
            let results: Vec<Result<String, String>> =
                paths.par_iter().map(|p| pull_ff_only(p)).collect();
            let ok = results.iter().filter(|r| r.is_ok()).count();
            let fail = results.len() - ok;
            let _ = tx.send(format!("Pull (ff-only) done: {ok} updated, {fail} failed."));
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
                        let behind = sr.repos.iter().filter(|r| r.behind > 0).count();
                        self.status = format!(
                            "Scanned {} repo(s) in {} ms ({dirty} dirty, {ahead} ahead, {behind} behind)",
                            sr.repos.len(),
                            sr.elapsed_ms
                        );
                        self.status_err = false;
                        self.repos = sr.repos;
                        self.apply_sort();
                        self.refresh_selected_details();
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

        if let Some(rx) = &self.bulk_rx {
            if let Ok(msg) = rx.try_recv() {
                self.bulk_rx = None;
                self.status = msg;
                self.status_err = false;
                self.start_scan();
            } else {
                ctx.request_repaint_after(std::time::Duration::from_millis(150));
            }
        }

        let busy = self.scan_rx.is_some() || self.bulk_rx.is_some();

        egui::Panel::top("top").show(ui, |ui| {
            ui.add_space(4.0);
            ui.horizontal(|ui| {
                ui.heading("Git Radar");
                ui.add_space(6.0);
                ui.add(egui::TextEdit::singleline(&mut self.root).desired_width(190.0));
                if ui.add_enabled(!busy, egui::Button::new("Scan")).clicked() {
                    self.start_scan();
                }
                if ui
                    .add_enabled(!busy && !self.repos.is_empty(), egui::Button::new("Fetch All"))
                    .clicked()
                {
                    let paths = self.repos.iter().map(|r| r.path.clone()).collect();
                    self.start_bulk_fetch(paths);
                }
                if ui
                    .add_enabled(!busy, egui::Button::new("Pull Clean"))
                    .on_hover_text("Fast-forward pull only clean repos that are behind remote")
                    .clicked()
                {
                    self.start_bulk_pull_clean();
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
                    (Filter::Ahead, "Ahead"),
                    (Filter::Behind, "Behind"),
                    (Filter::Stashed, "Stashed"),
                    (Filter::Stale30, "Stale > 30d"),
                ] {
                    if ui.selectable_label(self.filter == f, label).clicked() {
                        self.filter = f;
                    }
                }
                ui.separator();
                let prev = self.sort_by;
                for (s, label) in [
                    (SortBy::ActionFirst, "Action First"),
                    (SortBy::Recent, "Recent"),
                    (SortBy::NameAsc, "Name"),
                ] {
                    if ui.selectable_label(self.sort_by == s, label).clicked() {
                        self.sort_by = s;
                    }
                }
                if prev != self.sort_by {
                    self.apply_sort();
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

        // Right-hand Inspector Drawer
        let mut pending_action: Option<(PathBuf, &'static str)> = None;
        let mut pending_commit: Option<(PathBuf, String)> = None;

        if let Some(sel_path) = self.selected_path.clone() {
            if let Some(repo) = self.repos.iter().find(|r| r.path == sel_path).cloned() {
                egui::Panel::right("inspector")
                    .default_size(340.0)
                    .show(ui, |ui| {
                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            ui.heading(&repo.name);
                            ui.with_layout(
                                egui::Layout::right_to_left(egui::Align::Center),
                                |ui| {
                                    if ui.small_button("Close").clicked() {
                                        self.selected_path = None;
                                        self.details = None;
                                    }
                                },
                            );
                        });
                        ui.label(
                            egui::RichText::new(repo.path.to_string_lossy().into_owned())
                                .weak()
                                .size(11.0),
                        );
                        ui.add_space(4.0);
                        ui.horizontal_wrapped(|ui| {
                            if !repo.remote_url.is_empty() {
                                if ui.small_button("Fetch").clicked() {
                                    pending_action = Some((repo.path.clone(), "fetch"));
                                }
                                if ui.small_button("Pull (ff)").clicked() {
                                    pending_action = Some((repo.path.clone(), "pull"));
                                }
                                if repo.ahead > 0 && ui.small_button("Push").clicked() {
                                    pending_action = Some((repo.path.clone(), "push"));
                                }
                            }
                            if repo.dirty_count > 0 && ui.small_button("Stash").clicked() {
                                pending_action = Some((repo.path.clone(), "stash"));
                            }
                            if repo.stash_count > 0 && ui.small_button("Stash Pop").clicked() {
                                pending_action = Some((repo.path.clone(), "stash_pop"));
                            }
                            if let Some(url) = &repo.github_web_url {
                                if ui.small_button("GitHub").clicked() {
                                    let _ = Command::new("cmd")
                                        .args(["/C", "start", "", url])
                                        .spawn();
                                }
                            }
                        });
                        ui.separator();

                        if repo.dirty_count > 0 {
                            ui.label(egui::RichText::new("Quick Commit (stages all):").strong());
                            ui.add(
                                egui::TextEdit::singleline(&mut self.commit_msg)
                                    .desired_width(f32::INFINITY)
                                    .hint_text("Commit message..."),
                            );
                            if ui
                                .add_enabled(
                                    !self.commit_msg.trim().is_empty(),
                                    egui::Button::new("Commit Changes"),
                                )
                                .clicked()
                            {
                                pending_commit =
                                    Some((repo.path.clone(), self.commit_msg.clone()));
                            }
                            ui.separator();
                        }

                        egui::ScrollArea::vertical().show(ui, |ui| {
                            if let Some(d) = &self.details {
                                if !d.dirty_files.is_empty() {
                                    ui.label(
                                        egui::RichText::new(format!(
                                            "Dirty Files ({})",
                                            d.dirty_files.len()
                                        ))
                                        .strong()
                                        .color(egui::Color32::from_rgb(245, 180, 75)),
                                    );
                                    for f in &d.dirty_files {
                                        ui.monospace(f);
                                    }
                                    ui.add_space(6.0);
                                }
                                if !d.diff_stat.is_empty() {
                                    ui.label(egui::RichText::new("Diff Summary").strong());
                                    ui.monospace(&d.diff_stat);
                                    ui.add_space(6.0);
                                }
                                if !d.stashes.is_empty() {
                                    ui.label(
                                        egui::RichText::new(format!("Stashes ({})", d.stashes.len()))
                                            .strong(),
                                    );
                                    for st in &d.stashes {
                                        ui.label(egui::RichText::new(st).size(11.0));
                                    }
                                    ui.add_space(6.0);
                                }
                                ui.label(egui::RichText::new("Recent Commits").strong());
                                for c in &d.recent_commits {
                                    ui.label(egui::RichText::new(c).size(11.5).weak());
                                }
                            }
                        });
                    });
            }
        }

        egui::CentralPanel::default().show(ui, |ui| {
            let visible: Vec<RepoStatus> = self
                .repos
                .iter()
                .filter(|r| self.matches(r))
                .cloned()
                .collect();
            if visible.is_empty() && !busy {
                ui.centered_and_justified(|ui| {
                    ui.label("No matching git repositories found.");
                });
                return;
            }

            let mut select_repo: Option<PathBuf> = None;

            egui::ScrollArea::vertical().show(ui, |ui| {
                for r in visible {
                    let is_sel = self.selected_path.as_ref() == Some(&r.path);
                    let frame = egui::Frame::group(ui.style()).stroke(if is_sel {
                        egui::Stroke::new(1.5, egui::Color32::from_rgb(100, 165, 250))
                    } else {
                        ui.style().visuals.widgets.noninteractive.bg_stroke
                    });
                    frame.show(ui, |ui| {
                        ui.horizontal(|ui| {
                            if ui
                                .add_sized(
                                    [145.0, 20.0],
                                    egui::Button::new(egui::RichText::new(&r.name).strong())
                                        .frame(false),
                                )
                                .on_hover_text("Click to inspect dirty files, diff & commits")
                                .clicked()
                            {
                                select_repo = Some(r.path.clone());
                            }

                            ui.add_sized(
                                [95.0, 20.0],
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
                                ui.label(
                                    egui::RichText::new(format!("{} stash", r.stash_count)).weak(),
                                );
                            }
                            ui.label(
                                egui::RichText::new(format!("{}d ago", r.days_since_commit)).weak(),
                            );

                            ui.with_layout(
                                egui::Layout::right_to_left(egui::Align::Center),
                                |ui| {
                                    if ui.small_button("Folder").clicked() {
                                        let _ = Command::new("explorer").arg(&r.path).spawn();
                                    }
                                    if ui.small_button("Terminal").clicked() {
                                        let _ = Command::new("cmd")
                                            .args([
                                                "/C",
                                                "start",
                                                "powershell",
                                                "-NoExit",
                                                "-Command",
                                                &format!("Set-Location '{}'", r.path.display()),
                                            ])
                                            .spawn();
                                    }
                                    if ui.small_button("VS Code").clicked() {
                                        let _ = Command::new("cmd")
                                            .args(["/C", "code", &r.path.to_string_lossy()])
                                            .spawn();
                                    }
                                    if ui.small_button("Inspect").clicked() {
                                        select_repo = Some(r.path.clone());
                                    }
                                },
                            );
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

            if let Some(p) = select_repo {
                self.details = Some(load_repo_details(&p));
                self.selected_path = Some(p);
            }
        });

        if let Some((path, msg)) = pending_commit {
            match quick_commit(&path, &msg) {
                Ok(out) => {
                    self.status = out;
                    self.status_err = false;
                    self.commit_msg.clear();
                    self.start_scan();
                }
                Err(e) => {
                    self.status = e;
                    self.status_err = true;
                }
            }
        } else if let Some((path, act)) = pending_action {
            let res = match act {
                "fetch" => fetch_repo(&path),
                "pull" => pull_ff_only(&path),
                "push" => run_git_action(&path, &["push"]),
                "stash" => run_git_action(&path, &["stash", "push", "-u"]),
                "stash_pop" => run_git_action(&path, &["stash", "pop"]),
                _ => Err("Unknown action".into()),
            };
            match res {
                Ok(msg) => {
                    self.status = msg;
                    self.status_err = false;
                    self.start_scan();
                }
                Err(e) => {
                    self.status = e;
                    self.status_err = true;
                }
            }
        }
    }
}
