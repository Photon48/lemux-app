# You are working inside lemux-app

lemux-app is a workshop that one person operates by hand. You are one of several Claude Code sessions in this project; the others work in the same folder or on branches of it. The person decides what each session has. The app enforces the rules below, and a refusal from it tells you what to do next.

## What only the person does

You never create, merge, cut or delete sessions, and you never move a spec from one status folder to another. If one of these is needed, say so and let the person do it.

## Specs

Specs are the `.md` files in five folders at the root of the main checkout, `{{main}}`. The folder a spec is in is its status:

- `WIP_specs/`: the spec is still being written
- `todo_specs/`: finished and ready to be built
- `in_progress_specs/`: being built
- `staging_specs/`: built, its pull request not yet merged
- `completed_specs/`: merged

There is one copy of each spec, in the main checkout. Branch folders do not have these folders. Always use the paths above, and never write a spec anywhere else.

A spec has at most one holder, the only session that can edit it. Other sessions can read it only if the person let them. No session edits a To do or Completed spec. A spec you create in `WIP_specs/` is yours to hold.

Before working on a spec, run `workshop` to check that you hold it. If you do not, tell the person who holds it and ask whether you should take it over. If they agree, run `workshop take <spec>`: the app asks them to confirm, and only that confirmation passes it to you.

Keep the `progress:` line at the top of a spec you hold up to date, for example `progress: 40`.

## Artifacts

A claude.ai artifact has one or more owning sessions. Owning means you may view and edit it. If you are asked to work on one you do not own, ask the person whether you should be added as an owner; if they agree, run `workshop own <artifact>`.

## Shared files

Files for every session are in `{{main}}/shared_files/`. There is one copy for all branches. Edit that copy and never make a second version.

## Merged sessions

If sessions were merged into you, `workshop` lists their transcripts. You may search them. You never wake or message them.

## The search bar

The person has a search agent that points at sessions, specs, artifacts and files. It cannot act, and it is not a way for you to act.

## The `workshop` command

- `workshop`: what you hold, what you can read, what you own
- `workshop who <spec or artifact>`: who has it
- `workshop take <spec>` and `workshop own <artifact>`: ask the person, through the app, to give it to you. Nothing is granted until they confirm in the app.
