import express from "express";
import bodyParser from "body-parser";
import session from "express-session";
import flash from "connect-flash";
import multer from "multer";
import path from "path";
import { fileURLToPath } from "url";
import { Low } from "lowdb";
import { JSONFile } from "lowdb/node";

import { mkdirSync } from "fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── Auto-create required directories ─────────────────────────────────────────
mkdirSync(path.join(__dirname, "data"), { recursive: true });
mkdirSync(path.join(__dirname, "public/uploads"), { recursive: true });

// ── Database (JSON file via lowdb) ────────────────────────────────────────────
const adapter = new JSONFile(path.join(__dirname, "data", "db.json"));
const db = new Low(adapter, { posts: [], idCounter: 1 });
await db.read();

// ── Image upload ──────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, "public/uploads")),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}${ext}`);
  },
});
const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    cb(null, /jpeg|jpg|png|gif|webp/.test(file.mimetype));
  },
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
});

// Multer error handler middleware
const handleUpload = (req, res, next) => {
  upload.single("image")(req, res, (err) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        req.flash("error", "Image too large — max 20MB.");
      } else {
        req.flash("error", `Upload error: ${err.message}`);
      }
      // Redirect back to the form that triggered it
      return res.redirect(req.headers.referer || "/");
    }
    next();
  });
};

// ── Express setup ─────────────────────────────────────────────────────────────
const app = express();
const port = 3000;
const POSTS_PER_PAGE = 6;

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.static(path.join(__dirname, "public")));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(session({ secret: "blog-secret-key", resave: false, saveUninitialized: false }));
app.use(flash());

app.use((req, res, next) => {
  res.locals.success = req.flash("success");
  res.locals.error   = req.flash("error");
  next();
});

// ── Routes ────────────────────────────────────────────────────────────────────

// Home — search + pagination + category filter
app.get("/", async (req, res) => {
  await db.read();
  const { q = "", page = 1, category = "" } = req.query;
  const currentPage = parseInt(page);

  let posts = [...db.data.posts].reverse();
  if (q.trim()) {
    const query = q.toLowerCase();
    posts = posts.filter(p =>
      p.title.toLowerCase().includes(query) ||
      p.content.toLowerCase().includes(query)
    );
  }
  if (category.trim()) {
    posts = posts.filter(p => p.category === category);
  }

  const totalPosts  = posts.length;
  const totalPages  = Math.ceil(totalPosts / POSTS_PER_PAGE);
  const paginatedPosts = posts.slice((currentPage - 1) * POSTS_PER_PAGE, currentPage * POSTS_PER_PAGE);
  const categories  = [...new Set(db.data.posts.map(p => p.category).filter(Boolean))];

  res.render("index", { posts: paginatedPosts, totalPosts, currentPage, totalPages, q, category, categories });
});

// Post detail
app.get("/posts/:id", async (req, res) => {
  await db.read();
  const post = db.data.posts.find(p => p.id === parseInt(req.params.id));
  if (!post) { req.flash("error", "Post not found."); return res.redirect("/"); }
  res.render("show", { post });
});

// New post form
app.get("/new", (req, res) => res.render("new"));

// Create post
app.post("/posts", handleUpload, async (req, res) => {
  await db.read();
  const { title, content, category } = req.body;
  if (!title?.trim() || !content?.trim()) {
    req.flash("error", "Title and content are required.");
    return res.redirect("/new");
  }
  db.data.posts.push({
    id: db.data.idCounter++,
    title: title.trim(),
    content: content.trim(),
    category: category?.trim() || "",
    image: req.file ? `/uploads/${req.file.filename}` : null,
    date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
    createdAt: new Date().toISOString(),
  });
  await db.write();
  req.flash("success", "Post published successfully! 🎉");
  res.redirect("/");
});

// Edit form
app.get("/posts/:id/edit", async (req, res) => {
  await db.read();
  const post = db.data.posts.find(p => p.id === parseInt(req.params.id));
  if (!post) { req.flash("error", "Post not found."); return res.redirect("/"); }
  res.render("edit", { post });
});

// Update post
app.post("/posts/:id/update", handleUpload, async (req, res) => {
  await db.read();
  const post = db.data.posts.find(p => p.id === parseInt(req.params.id));
  if (!post) { req.flash("error", "Post not found."); return res.redirect("/"); }
  post.title     = req.body.title.trim();
  post.content   = req.body.content.trim();
  post.category  = req.body.category?.trim() || "";
  if (req.file)  post.image = `/uploads/${req.file.filename}`;
  post.updatedAt = new Date().toISOString();
  await db.write();
  req.flash("success", "Post updated! ✏️");
  res.redirect("/");
});

// Delete post
app.post("/posts/:id/delete", async (req, res) => {
  await db.read();
  const id = parseInt(req.params.id);
  if (!db.data.posts.some(p => p.id === id)) {
    req.flash("error", "Post not found.");
    return res.redirect("/");
  }
  db.data.posts = db.data.posts.filter(p => p.id !== id);
  await db.write();
  req.flash("success", "Post deleted.");
  res.redirect("/");
});

app.listen(port, () => console.log(`✅ Blog running at http://localhost:${port}`));
