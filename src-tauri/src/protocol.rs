// 自定义 URI 协议 `haystack-asset://localhost/<percent-encoded-abs-path>`
// 让 webview 不靠 HTTP 端口就能渲染本机文件(缩略图/预览),scope 由 ConfigStore 校验。
// 前端通过 Tauri JS API 的 convertFileSrc(absPath, "haystack-asset") 生成 URL。
use std::borrow::Cow;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
use tauri::http::{Request, Response, StatusCode};
use tauri::{Manager, UriSchemeContext, Wry};

use crate::config::ConfigStore;

pub const SCHEME: &str = "haystack-asset";
const MAX_DOCUMENT_BYTES: u64 = 32 * 1024 * 1024;
const DOCUMENT_PREVIEW_EXTENSIONS: &[&str] = &[
    "docx", "docm", "dotx", "xlsx", "xls", "xlsb", "xlsm", "xltx", "ods", "csv", "tsv", "pptx",
    "ppsx", "pptm", "potx", "numbers",
];

pub fn handle(
    ctx: UriSchemeContext<Wry>,
    request: Request<Vec<u8>>,
) -> Response<Cow<'static, [u8]>> {
    let app = ctx.app_handle();

    // URL 形如:
    //   macOS/Linux: haystack-asset://localhost/<encodeURIComponent(abs)>
    //   Windows    : http://haystack-asset.localhost/<encodeURIComponent(abs)>
    // path() 留着 percent encoding,先剥前导 / 再解码,自动恢复原始绝对路径。
    let raw = request.uri().path();
    let decoded = percent_decode_str(raw.trim_start_matches('/'))
        .decode_utf8_lossy()
        .into_owned();
    let target = PathBuf::from(&decoded);
    if !target.is_absolute() {
        return reply(StatusCode::BAD_REQUEST, "absolute path required");
    }

    let store = match app.try_state::<ConfigStore>() {
        Some(s) => s,
        None => return reply(StatusCode::INTERNAL_SERVER_ERROR, "config store missing"),
    };
    let cfg = store.browsing_snapshot();

    let in_root = cfg.roots.iter().any(|r| target.starts_with(&r.path));
    if !in_root {
        return reply(StatusCode::FORBIDDEN, "outside configured roots");
    }

    let canonical = match target.canonicalize() {
        Ok(p) => p,
        Err(_) => return reply(StatusCode::NOT_FOUND, "not found"),
    };
    let safe = cfg.roots.iter().any(|r| {
        let rc = r.path.canonicalize().unwrap_or_else(|_| r.path.clone());
        canonical.starts_with(&rc)
    });
    if !safe {
        return reply(StatusCode::FORBIDDEN, "symlink escape blocked");
    }
    if canonical.is_dir() {
        return reply(StatusCode::FORBIDDEN, "directory listing disabled");
    }

    serve_asset(&target, &canonical)
}

fn is_document_preview(path: &Path) -> bool {
    // 仅检查文件名的最后一个后缀，也处理文件名恰好是 ".docx" 的隐藏文件。
    let Some(name) = path.file_name() else {
        return false;
    };
    let bytes = name.as_encoded_bytes();
    let Some(dot) = bytes.iter().rposition(|&byte| byte == b'.') else {
        return false;
    };
    let ext = &bytes[dot + 1..];
    DOCUMENT_PREVIEW_EXTENSIONS
        .iter()
        .any(|candidate| ext.eq_ignore_ascii_case(candidate.as_bytes()))
}

// 元数据只用于提前拒绝大文件。文件在读取过程中仍可能增长，多读一个字节判断是否超限。
fn read_limited(reader: impl Read, size: u64, limit: u64) -> io::Result<Option<Vec<u8>>> {
    if size > limit {
        return Ok(None);
    }
    let mut bytes = Vec::with_capacity(size as usize + 1);
    reader.take(limit + 1).read_to_end(&mut bytes)?;
    Ok((bytes.len() as u64 <= limit).then_some(bytes))
}

fn serve_asset(target: &Path, canonical: &Path) -> Response<Cow<'static, [u8]>> {
    // 软链接和实际文件的后缀可能不同。
    let result = if is_document_preview(target) || is_document_preview(canonical) {
        std::fs::File::open(canonical)
            .and_then(|file| read_limited(&file, file.metadata()?.len(), MAX_DOCUMENT_BYTES))
    } else {
        std::fs::read(canonical).map(Some)
    };
    let data = match result {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return reply(StatusCode::PAYLOAD_TOO_LARGE, "Document exceeds 32 MiB"),
        Err(e) => return reply(StatusCode::NOT_FOUND, &e.to_string()),
    };

    let mime = mime_guess::from_path(canonical).first_or_octet_stream();
    let essence = mime.essence_str();
    let content_type = if essence.starts_with("text/")
        || essence == "application/json"
        || essence == "application/javascript"
        || essence == "application/xml"
    {
        format!("{}; charset=utf-8", essence)
    } else {
        essence.to_string()
    };

    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", content_type)
        .header("Access-Control-Allow-Origin", "*")
        .body(Cow::Owned(data))
        .unwrap_or_else(|_| reply(StatusCode::INTERNAL_SERVER_ERROR, "response build failed"))
}

fn reply(code: StatusCode, msg: &str) -> Response<Cow<'static, [u8]>> {
    let mut response = Response::builder().status(code);
    if code == StatusCode::PAYLOAD_TOO_LARGE {
        response = response.header("Access-Control-Allow-Origin", "*");
    }
    response
        .header("Content-Type", "text/plain; charset=utf-8")
        .body(Cow::Owned(msg.as_bytes().to_vec()))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limited_read_accepts_exact_limit_and_stops_after_one_extra_byte() {
        assert_eq!(read_limited(&b"1234"[..], 4, 4).unwrap().unwrap(), b"1234");
        let mut growing = &b"12345678"[..];
        assert!(read_limited(&mut growing, 2, 4).unwrap().is_none());
        assert_eq!(growing, b"678");
    }

    #[test]
    fn limits_only_supported_document_extensions() {
        for name in [
            ".DocX",
            "word.docm",
            "letter.dotx",
            "统计.XlSx",
            "data.xls",
            "data.xlsb",
            "data.xlsm",
            "template.xltx",
            "data.ods",
            "库存.Numbers",
            "a.CSV",
            "a.tSv",
            "slides.pptx",
            "show.ppSx",
            "slides.pptm",
            "template.potx",
        ] {
            assert!(is_document_preview(Path::new(name)), "{name}");
        }
        for name in [
            "folder.docx/report.doc",
            "slides.ppt",
            "a.xlsx.bak",
            "csv",
            "movie.mp4",
        ] {
            assert!(!is_document_preview(Path::new(name)), "{name}");
        }
    }

    #[test]
    fn oversized_document_returns_readable_413_even_through_an_alias() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report.XLSm");
        std::fs::File::create(&path)
            .unwrap()
            .set_len(MAX_DOCUMENT_BYTES + 1)
            .unwrap();
        let response = serve_asset(Path::new("alias.bin"), &path);
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(response.headers()["Access-Control-Allow-Origin"], "*");

        let renamed = dir.path().join("report.bin");
        std::fs::rename(path, &renamed).unwrap();
        for name in ["alias.DOCX", "alias.pptX", "alias.tsv"] {
            assert_eq!(
                serve_asset(Path::new(name), &renamed).status(),
                StatusCode::PAYLOAD_TOO_LARGE
            );
        }
        std::fs::write(&renamed, b"small").unwrap();
        assert_eq!(serve_asset(&renamed, &renamed).body().as_ref(), b"small");
    }
}
