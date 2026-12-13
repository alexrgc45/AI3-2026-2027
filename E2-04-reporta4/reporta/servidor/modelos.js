const mongoose = require('mongoose');
const crypto = require('crypto');

const { Schema } = mongoose;

const ocorrenciaSchema = new Schema({
  _id: { type: String, default: () => crypto.randomUUID() },
  categoria: { type: String, required: true },
  descricao: { type: String, required: true },
  localizacao: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    precisao: { type: Number, required: true }
  },
  temFotografia: { type: Boolean, default: false },
  estado: { type: String, enum: ['aberta', 'em-resolucao', 'resolvida'], default: 'aberta' },
  comunicacoes: { type: Number, default: 1 },
  criadaEm: { type: Date, required: true },
  atualizadaEm: { type: Date, required: true },
  versao: { type: Number, required: true },
  participantes: { type: [String], default: [] } // nunca é exposto pela API
}, { versionKey: false });

ocorrenciaSchema.index({ categoria: 1, estado: 1 });

// A fotografia fica à parte; o _id é o id da ocorrência.
const fotografiaSchema = new Schema({
  _id: String,
  dados: { type: Buffer, required: true }
}, { versionKey: false });

const chaveSchema = new Schema({
  cidadao: { type: String, required: true },
  chave: { type: String, required: true },
  fingerprint: { type: String, required: true },
  status: { type: Number, required: true },
  body: { type: Schema.Types.Mixed, required: true },
  location: { type: String, required: true },
  criadoEm: { type: Date, default: Date.now, expires: 60 * 60 * 24 } // TTL de 24 h
}, { versionKey: false });

chaveSchema.index({ cidadao: 1, chave: 1 }, { unique: true });

const contadorSchema = new Schema({
  _id: String,
  valor: { type: Number, default: 0 }
}, { versionKey: false });

module.exports = {
  Ocorrencia: mongoose.model('Ocorrencia', ocorrenciaSchema),
  Fotografia: mongoose.model('Fotografia', fotografiaSchema),
  ChaveIdempotencia: mongoose.model('ChaveIdempotencia', chaveSchema),
  Contador: mongoose.model('Contador', contadorSchema)
};
