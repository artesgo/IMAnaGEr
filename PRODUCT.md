# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person, on their own Windows PC, managing their own collection of images. They are browsing, viewing and organising images that already live in folders on disk.

## Product Purpose

A desktop image manager: browse local folders, preview images, open a lightbox, read file details, and tag images with labels so they can be found again. Success means the right image is found and looked at quickly, without leaving the app or hunting through Explorer.

## Positioning

Local-first and label-driven: files stay exactly where they are on disk, and labels are layered over the folder tree instead of replacing it.

## Operating Context

Windows desktop app built with Tauri and React. Images live in ordinary folders and drives; the person sets a default folder, pins folders, excludes folders from search, and moves between browsing and searching. Labels are kept by the app per file path, alongside a list of recently used labels.

## Capabilities and Constraints

Folder tree browsing, drives and breadcrumbs; create folder, rename, move and delete; search that skips excluded folders; previews for formats the webview can decode; lightbox and details panel; labels matched with AND. Existing labels and the folder structure already in use must keep working. No cloud upload. These facts are read from the code; the owner confirmed the users, the focus on viewing, and that labels and folders must be preserved.

## Brand Commitments

The app is named "imanager" and runs dark by default.

## Evidence on Hand

No real screenshots, testimonials, press or marketing copy; the README is the Tauri template. Future work must not invent customers, benchmarks or claims.

## Product Principles

- Looking at images is the main job: previews and the lightbox stay fast and prominent.
- The file system is the source of truth; labels add on top and never own the files.
- Work already done is respected: existing labels and folders keep working.
- It serves one person's own collection, so personal recall speed beats team collaboration.
