use image::ImageDecoder;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
    modified: Option<u64>,
    created: Option<u64>,
}

fn millis(t: Option<SystemTime>) -> Option<u64> {
    t.and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

fn to_entry(path: &Path, meta: &fs::Metadata) -> Entry {
    Entry {
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.display().to_string()),
        path: path.to_string_lossy().into_owned(),
        is_dir: meta.is_dir(),
        size: if meta.is_dir() { 0 } else { meta.len() },
        modified: millis(meta.modified().ok()),
        created: millis(meta.created().ok()),
    }
}

#[tauri::command]
fn list_dir(path: String) -> Result<Vec<Entry>, String> {
    let dir = fs::read_dir(&path).map_err(|e| format!("Cannot open folder: {e}"))?;
    let mut entries: Vec<Entry> = dir
        .flatten()
        .filter_map(|item| {
            let meta = item.metadata().ok()?;
            Some(to_entry(&item.path(), &meta))
        })
        .collect();

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command]
fn stat_paths(paths: Vec<String>) -> Vec<Entry> {
    paths
        .iter()
        .filter_map(|path| {
            let path = Path::new(path);
            let meta = fs::metadata(path).ok()?;
            meta.is_file().then(|| to_entry(path, &meta))
        })
        .collect()
}

const THUMB_SIZE: u32 = 336;

// shortcut: thumbnails for old versions of an edited file are never pruned. The key
// carries the file's size and mtime, so they only cost disk; add a sweep if it grows.

// Cache key: the path, plus the file's size and mtime, so an edited or replaced
// image gets a fresh thumbnail without any explicit invalidation.
fn thumb_key(source: &Path, meta: &fs::Metadata) -> String {
    let mut hasher = DefaultHasher::new();
    // Windows paths are case-insensitive, so "A.jpg" and "a.jpg" share a cache entry.
    source.to_string_lossy().to_lowercase().hash(&mut hasher);
    meta.len().hash(&mut hasher);
    millis(meta.modified().ok()).hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

// The cache is disposable, but the index of which file owns which thumbnail is not
// derivable from the file names. It is append-only: "+ path<TAB>key" and "- path",
// replayed on startup, so a move or delete can find every thumbnail under a folder.
static CACHE: OnceLock<PathBuf> = OnceLock::new();
static INDEX: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

fn thumb_cache() -> Option<&'static Path> {
    CACHE.get().map(PathBuf::as_path)
}

fn cache_rel(path: &Path) -> String {
    path.to_string_lossy().to_lowercase()
}

fn under(path: &str, root: &str) -> bool {
    path.strip_prefix(root)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('\\') || rest.starts_with('/'))
}

fn load_index(dir: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(text) = fs::read_to_string(dir.join("thumbs.index")) else {
        return map;
    };
    for line in text.lines() {
        if let Some((path, key)) = line
            .strip_prefix("+ ")
            .and_then(|line| line.split_once('\t'))
        {
            map.insert(path.to_string(), key.to_string());
        } else if let Some(path) = line.strip_prefix("- ") {
            map.remove(path);
        }
    }
    map
}

fn append_index(dir: &Path, line: &str) {
    use std::io::Write;
    let _ = fs::create_dir_all(dir);
    if let Ok(mut index) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("thumbs.index"))
    {
        let _ = writeln!(index, "{line}");
    }
}

fn index_update(change: impl FnOnce(&mut HashMap<String, String>, &Path)) {
    let Some(root) = thumb_cache() else { return };
    let dir = root.join("thumbnails");
    let mut guard = INDEX
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let map = guard.get_or_insert_with(|| load_index(&dir));
    change(map, &dir);
}

fn remember_thumb(source: &Path, key: &str) {
    index_update(|map, dir| {
        let path = cache_rel(source);
        if map.get(&path).is_some_and(|known| known == key) {
            return;
        }
        map.insert(path.clone(), key.to_string());
        append_index(dir, &format!("+ {path}\t{key}"));
    });
}

// Drop every thumbnail under a deleted file or folder.
fn forget_thumbs(path: &Path) {
    index_update(|map, dir| {
        let root = cache_rel(path);
        let gone: Vec<String> = map
            .keys()
            .filter(|known| under(known, &root))
            .cloned()
            .collect();
        for known in gone {
            if let Some(key) = map.remove(&known) {
                let _ = fs::remove_file(dir.join(format!("{key}.webp")));
                append_index(dir, &format!("- {known}"));
            }
        }
    });
}

// Carry thumbnails along with a moved or renamed file or folder, so they are not
// decoded again at the new path.
fn carry_thumbs(from: &Path, to: &Path) {
    index_update(|map, dir| {
        let from = cache_rel(from);
        let to = cache_rel(to);
        let moves: Vec<(String, String)> = map
            .keys()
            .filter(|known| under(known, &from))
            .map(|known| (known.clone(), format!("{to}{}", &known[from.len()..])))
            .collect();
        for (known, next) in moves {
            let Some(key) = map.remove(&known) else {
                continue;
            };
            let Ok(meta) = fs::metadata(&next) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let fresh = thumb_key(Path::new(&next), &meta);
            let old_file = dir.join(format!("{key}.webp"));
            let new_file = dir.join(format!("{fresh}.webp"));
            if old_file.exists() && !new_file.exists() {
                let _ = fs::rename(&old_file, &new_file);
            }
            if new_file.exists() {
                map.insert(next.clone(), fresh.clone());
                append_index(dir, &format!("+ {next}\t{fresh}"));
            }
        }
    });
}

fn make_thumb(cache_dir: &Path, source: &Path) -> Result<PathBuf, String> {
    let meta = fs::metadata(source).map_err(|e| format!("Cannot read image: {e}"))?;
    if !meta.is_file() {
        return Err("Not a file".into());
    }
    let dir = cache_dir.join("thumbnails");
    let key = thumb_key(source, &meta);
    let target = dir.join(format!("{key}.webp"));
    if target.is_file() {
        // Recorded again in case the index missed this file (crash between write and log).
        remember_thumb(source, &key);
        return Ok(target);
    }

    let image = image::ImageReader::open(source)
        .map_err(|e| e.to_string())?
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .decode()
        .map_err(|e| format!("Cannot decode image: {e}"))?;
    let thumb = image.thumbnail(THUMB_SIZE, THUMB_SIZE);

    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let temp = dir.join(format!("{key}.tmp"));
    thumb
        .save_with_format(&temp, image::ImageFormat::WebP)
        .map_err(|e| e.to_string())?;
    // Rename last, so a crash or a parallel request never leaves a half-written thumb.
    fs::rename(&temp, &target).map_err(|e| e.to_string())?;
    remember_thumb(source, &key);
    Ok(target)
}

#[tauri::command]
async fn thumbnail(path: String) -> Result<String, String> {
    let cache = thumb_cache()
        .ok_or("Thumbnail cache is not ready")?
        .to_path_buf();
    tauri::async_runtime::spawn_blocking(move || make_thumb(&cache, Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
        .map(|thumb| thumb.to_string_lossy().into_owned())
}

fn walk(
    dir: &Path,
    query: &str,
    depth: usize,
    out: &mut Vec<Entry>,
    limit: usize,
    excluded: &[String],
) {
    // shortcut: capped depth and result count keep huge folders responsive.
    if depth > 20 || out.len() >= limit || is_excluded(dir, excluded) {
        return;
    }
    let Ok(items) = fs::read_dir(dir) else { return };
    for item in items.flatten() {
        if out.len() >= limit {
            return;
        }
        let Ok(file_type) = item.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let path = item.path();
        if file_type.is_dir() && is_excluded(&path, excluded) {
            continue;
        }
        let name = item.file_name().to_string_lossy().into_owned();
        if name.to_lowercase().contains(query) {
            if let Ok(meta) = item.metadata() {
                out.push(to_entry(&path, &meta));
            }
        }
        if file_type.is_dir() && !name.starts_with('.') {
            walk(&path, query, depth + 1, out, limit, excluded);
        }
    }
}

fn is_excluded(path: &Path, excluded: &[String]) -> bool {
    excluded.iter().any(|excluded| {
        let excluded = Path::new(excluded);
        if cfg!(windows) {
            path.to_string_lossy()
                .eq_ignore_ascii_case(&excluded.to_string_lossy())
        } else {
            path == excluded
        }
    })
}

#[tauri::command]
fn search(root: String, query: String, excluded: Vec<String>) -> Result<Vec<Entry>, String> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    walk(Path::new(&root), &query, 0, &mut results, 500, &excluded);
    results.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(results)
}

fn validate_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Name cannot be empty".into());
    }
    if name == "." || name == ".." {
        return Err("Invalid name".into());
    }
    if name.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*')
    }) {
        return Err("Name contains characters that are not allowed".into());
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Err("Name cannot end with a dot or space".into());
    }
    Ok(name)
}

#[tauri::command]
fn create_folder(parent: String, name: String) -> Result<String, String> {
    let name = validate_name(&name)?;
    let path = Path::new(&parent).join(name);
    if path.exists() {
        return Err("Something with that name already exists".into());
    }
    fs::create_dir(&path).map_err(|e| format!("Could not create folder: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn delete_entry(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    let meta = fs::symlink_metadata(&target).map_err(|e| format!("Cannot delete: {e}"))?;
    if meta.is_dir() {
        fs::remove_dir_all(&target).map_err(|e| format!("Could not delete folder: {e}"))?;
    } else {
        fs::remove_file(&target).map_err(|e| format!("Could not delete file: {e}"))?;
    }
    forget_thumbs(&target);
    Ok(())
}

#[tauri::command]
fn move_entry(from: String, to_dir: String, rename: Option<String>) -> Result<String, String> {
    let source = PathBuf::from(&from);
    let original = source
        .file_name()
        .ok_or("Cannot move this item")?
        .to_owned();
    let name = match rename {
        Some(name) => PathBuf::from(validate_name(&name)?),
        None => PathBuf::from(original),
    };
    let target = Path::new(&to_dir).join(&name);
    if target == source {
        return Ok(from);
    }
    if target.exists() {
        return Err(format!(
            "A file or folder named \"{}\" already exists there",
            name.to_string_lossy()
        ));
    }
    if target.starts_with(&source) {
        return Err("Cannot move a folder into itself".into());
    }
    // shortcut: rename only, so moves across drives fail with the OS error.
    fs::rename(&source, &target).map_err(|e| format!("Could not move: {e}"))?;
    carry_thumbs(&source, &target);
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
fn rename_entry(path: String, name: String) -> Result<String, String> {
    let name = validate_name(&name)?;
    let source = PathBuf::from(&path);
    let parent = source.parent().ok_or("Cannot rename this item")?;
    let target = parent.join(name);
    if target == source {
        return Ok(path);
    }
    if target.exists() {
        return Err(format!("Something named \"{name}\" already exists here"));
    }
    fs::rename(&source, &target).map_err(|e| format!("Could not rename: {e}"))?;
    carry_thumbs(&source, &target);
    Ok(target.to_string_lossy().into_owned())
}

#[derive(Deserialize)]
struct CropRect {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

// Formats the editor can write; the save dialog's extension picks which one.
fn edit_format(ext: &str) -> Option<image::ImageFormat> {
    Some(match ext {
        "jpg" | "jpeg" | "jpe" | "jfif" => image::ImageFormat::Jpeg,
        "png" => image::ImageFormat::Png,
        "webp" => image::ImageFormat::WebP,
        "bmp" => image::ImageFormat::Bmp,
        "tiff" | "tif" => image::ImageFormat::Tiff,
        "ico" => image::ImageFormat::Ico,
        "gif" => image::ImageFormat::Gif,
        _ => return None,
    })
}

fn extension_of(path: &Path) -> Option<String> {
    path.extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy())
    } else {
        a == b
    }
}

// Keep the extension the user typed when we can write it; otherwise fall back to the
// source's own format so "photo.avif" becomes "photo.jpg" instead of a failed save.
fn output_path(dest: &Path, source: &Path) -> Result<(PathBuf, image::ImageFormat), String> {
    if let Some(format) = extension_of(dest).as_deref().and_then(edit_format) {
        return Ok((dest.to_path_buf(), format));
    }
    let source_ext = extension_of(source)
        .filter(|ext| edit_format(ext).is_some())
        .unwrap_or_else(|| "png".into());
    let format = edit_format(&source_ext).ok_or("Unsupported image format")?;
    Ok((dest.with_extension(&source_ext), format))
}

fn write_picture(
    picture: &image::DynamicImage,
    path: &Path,
    format: image::ImageFormat,
) -> Result<(), String> {
    use std::io::{BufWriter, Write};
    let file = fs::File::create(path).map_err(|e| format!("Could not write the image: {e}"))?;
    let mut out = BufWriter::new(file);
    let written = match format {
        image::ImageFormat::Jpeg => picture.write_with_encoder(
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 92),
        ),
        _ => picture.write_to(&mut out, format),
    };
    written.map_err(|e| format!("Could not encode the image: {e}"))?;
    out.flush()
        .map_err(|e| format!("Could not write the image: {e}"))
}

fn write_edited(
    source: &Path,
    dest: &Path,
    crop: Option<CropRect>,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<String, String> {
    let (target, format) = output_path(dest, source)?;
    // Never replace the file being edited, whatever the save dialog returned.
    if same_path(source, dest) || same_path(source, &target) {
        return Err("Choose a different file name; the original is kept".into());
    }

    let mut decoder = image::ImageReader::open(source)
        .map_err(|e| format!("Cannot open image: {e}"))?
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .into_decoder()
        .map_err(|e| format!("Cannot decode image: {e}"))?;
    let orientation = decoder.orientation().map_err(|e| e.to_string())?;
    let mut picture = image::DynamicImage::from_decoder(decoder)
        .map_err(|e| format!("Cannot decode image: {e}"))?;
    // The preview is the browser's EXIF-corrected image, so bake the same rotation in.
    picture.apply_orientation(orientation);

    if let Some(rect) = crop {
        let fits = rect.width > 0
            && rect.height > 0
            && rect.x.saturating_add(rect.width) <= picture.width()
            && rect.y.saturating_add(rect.height) <= picture.height();
        if !fits {
            return Err("The crop is outside the image".into());
        }
        picture = picture.crop_imm(rect.x, rect.y, rect.width, rect.height);
    }

    match (width, height) {
        (None, None) => {}
        (Some(width), Some(height)) => {
            if width == 0 || height == 0 {
                return Err("The size must be at least 1 pixel".into());
            }
            if width > picture.width() || height > picture.height() {
                return Err("Upscaling is not supported; choose a smaller size".into());
            }
            if width != picture.width() || height != picture.height() {
                picture =
                    picture.resize_exact(width, height, image::imageops::FilterType::Lanczos3);
            }
        }
        _ => return Err("Give both a width and a height".into()),
    }

    let dir = target.parent().ok_or("Invalid destination")?;
    let name = target
        .file_name()
        .ok_or("Invalid destination")?
        .to_string_lossy();
    // Encode next to the target, then rename, so a failed write never leaves a half image.
    let temp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    if let Err(error) = write_picture(&picture, &temp, format) {
        let _ = fs::remove_file(&temp);
        return Err(error);
    }
    // Windows refuses to rename onto an existing file, and the dialog already asked about it.
    if target.exists() {
        let _ = fs::remove_file(&target);
    }
    fs::rename(&temp, &target).map_err(|e| {
        let _ = fs::remove_file(&temp);
        format!("Could not save the image: {e}")
    })?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
async fn save_edited_image(
    source: String,
    dest: String,
    crop: Option<CropRect>,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_edited(Path::new(&source), Path::new(&dest), crop, width, height)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_drives() -> Vec<String> {
    #[cfg(windows)]
    {
        (b'A'..=b'Z')
            .map(|letter| format!("{}:\\", letter as char))
            .filter(|drive| Path::new(drive).exists())
            .collect()
    }
    #[cfg(not(windows))]
    {
        vec!["/".to_string()]
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if let Ok(dir) = app.path().app_cache_dir() {
                let _ = CACHE.set(dir);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_dir,
            list_drives,
            search,
            stat_paths,
            thumbnail,
            create_folder,
            delete_entry,
            move_entry,
            rename_entry,
            save_edited_image
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("imanager-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn thumb_paths_cover_exact_file_and_subtrees() {
        assert!(under("c:\\pics", "c:\\pics"));
        assert!(under("c:\\pics\\a.jpg", "c:\\pics"));
        assert!(under("c:\\pics\\sub\\a.jpg", "c:\\pics"));
        assert!(!under("c:\\pics2", "c:\\pics"));
        assert!(!under("c:\\pics2\\a.jpg", "c:\\pics"));
        assert!(!under("c:\\pi", "c:\\pics"));
    }

    #[test]
    fn thumb_index_replays_adds_and_removes() {
        let dir = scratch("index");
        fs::write(
            dir.join("thumbs.index"),
            "+ c:\\a\\x.jpg\tabc\n+ c:\\a\\y.jpg\tdef\n- c:\\a\\x.jpg\n",
        )
        .unwrap();
        let map = load_index(&dir);
        assert_eq!(map.len(), 1);
        assert_eq!(map.get("c:\\a\\y.jpg").map(String::as_str), Some("def"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn names_are_validated() {
        assert!(validate_name("album").is_ok());
        assert!(validate_name("../escape").is_err());
        assert!(validate_name("bad/name").is_err());
        assert!(validate_name("").is_err());
        assert!(validate_name("trailing.").is_err());
    }

    #[test]
    fn at_least_one_drive_is_visible() {
        let drives = list_drives();
        assert!(!drives.is_empty());
        #[cfg(windows)]
        assert!(drives.iter().any(|drive| drive.ends_with(":\\")));
    }

    #[test]
    fn stat_paths_skips_missing_and_folders() {
        let dir = scratch("stat");
        let file = dir.join("a.png");
        fs::write(&file, b"data").unwrap();
        let found = stat_paths(vec![
            file.to_string_lossy().into_owned(),
            dir.join("missing.png").to_string_lossy().into_owned(),
            dir.to_string_lossy().into_owned(),
        ]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "a.png");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn thumbnails_are_cached_and_bounded() {
        let dir = scratch("thumb");
        let source = dir.join("photo.png");
        image::RgbaImage::from_fn(800, 600, |x, y| {
            image::Rgba([(x % 256) as u8, (y % 256) as u8, 40, 255])
        })
        .save(&source)
        .unwrap();

        let first = make_thumb(&dir, &source).unwrap();
        assert!(first.is_file());
        assert_eq!(make_thumb(&dir, &source).unwrap(), first);
        assert!(Path::new(&first).exists());

        let thumb = image::open(&first).unwrap();
        assert!(thumb.width() <= THUMB_SIZE && thumb.height() <= THUMB_SIZE);

        let undecodable = dir.join("broken.png");
        fs::write(&undecodable, b"not an image").unwrap();
        assert!(make_thumb(&dir, &undecodable).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rename_entry_renames_in_place() {
        let dir = scratch("rename");
        let parent = dir.to_string_lossy().into_owned();
        let album = create_folder(parent.clone(), "album".into()).unwrap();
        let renamed = rename_entry(album.clone(), "trip".into()).unwrap();
        assert!(Path::new(&renamed).is_dir());
        assert!(!Path::new(&album).exists());
        assert!(create_folder(parent.clone(), "other".into()).is_ok());
        assert!(rename_entry(renamed.clone(), "other".into()).is_err());
        assert!(rename_entry(renamed, "bad/name".into()).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn edited_images_are_written_without_touching_the_source() {
        let dir = scratch("edit");
        let source = dir.join("photo.png");
        image::RgbaImage::from_fn(400, 300, |x, y| {
            image::Rgba([(x % 256) as u8, (y % 256) as u8, 40, 255])
        })
        .save(&source)
        .unwrap();

        let crop = CropRect {
            x: 10,
            y: 20,
            width: 100,
            height: 80,
        };
        let cropped = write_edited(&source, &dir.join("crop.png"), Some(crop), None, None).unwrap();
        let opened = image::open(&cropped).unwrap();
        assert_eq!((opened.width(), opened.height()), (100, 80));

        // Crop and resize in one pass; the limit is the cropped size, not the source.
        let both = write_edited(
            &source,
            &dir.join("both.png"),
            Some(CropRect {
                x: 10,
                y: 20,
                width: 100,
                height: 80,
            }),
            Some(50),
            Some(40),
        )
        .unwrap();
        let opened = image::open(&both).unwrap();
        assert_eq!((opened.width(), opened.height()), (50, 40));
        assert!(write_edited(
            &source,
            &dir.join("bigger-than-crop.png"),
            Some(CropRect {
                x: 10,
                y: 20,
                width: 100,
                height: 80,
            }),
            Some(200),
            Some(80),
        )
        .is_err());

        let small =
            write_edited(&source, &dir.join("small.png"), None, Some(200), Some(150)).unwrap();
        let opened = image::open(&small).unwrap();
        assert_eq!((opened.width(), opened.height()), (200, 150));

        // A typed extension we can write wins; one we cannot keeps the source format.
        let jpeg =
            write_edited(&source, &dir.join("photo.jpg"), None, Some(100), Some(75)).unwrap();
        assert!(jpeg.ends_with("photo.jpg"));
        let fallback =
            write_edited(&source, &dir.join("copy.avif"), None, Some(50), Some(50)).unwrap();
        assert!(fallback.ends_with("copy.png"));

        // The original, upscaling, and a crop outside the image are refused.
        assert!(source.exists());
        assert!(write_edited(&source, &source, None, Some(100), Some(100)).is_err());
        assert!(write_edited(&source, &dir.join("big.png"), None, Some(800), Some(600)).is_err());
        let outside = CropRect {
            x: 0,
            y: 0,
            width: 401,
            height: 100,
        };
        assert!(
            write_edited(&source, &dir.join("outside.png"), Some(outside), None, None).is_err()
        );

        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn folders_files_search_move_delete() {
        let dir = scratch("flow");
        let parent = dir.to_string_lossy().into_owned();
        let album = create_folder(parent.clone(), "album".into()).unwrap();
        assert!(create_folder(parent.clone(), "album".into()).is_err());

        fs::write(dir.join("photo.png"), b"data").unwrap();
        let listing = list_dir(parent.clone()).unwrap();
        assert_eq!(listing.len(), 2);
        assert!(listing[0].is_dir && !listing[1].is_dir);

        let found = search(parent.clone(), "photo".into(), vec![]).unwrap();
        assert_eq!(found.len(), 1);

        let hidden = create_folder(parent.clone(), "hidden".into()).unwrap();
        fs::write(Path::new(&hidden).join("photo-secret.png"), b"data").unwrap();
        assert!(
            search(parent.clone(), "secret".into(), vec![hidden.clone()])
                .unwrap()
                .is_empty()
        );
        delete_entry(hidden).unwrap();

        let moved = move_entry(found[0].path.clone(), album.clone(), None).unwrap();
        assert!(Path::new(&moved).exists());
        assert!(!dir.join("photo.png").exists());

        // A name clash is refused, unless the caller supplies a new name.
        fs::write(dir.join("photo.png"), b"again").unwrap();
        assert!(move_entry(found[0].path.clone(), album.clone(), None).is_err());
        let copy = move_entry(
            found[0].path.clone(),
            album.clone(),
            Some("photo-copy.png".into()),
        )
        .unwrap();
        assert!(Path::new(&copy).exists() && copy.ends_with("photo-copy.png"));

        delete_entry(album).unwrap();
        assert_eq!(list_dir(parent).unwrap().len(), 0);
        fs::remove_dir_all(&dir).unwrap();
    }
}
